import * as vscode from 'vscode';
import { findMissingImports } from '../core/importResolver';
import { computeUsingInsertion } from '../core/usingInsert';
import { UnityProject } from '../services/unityProject';

const ADD_ALL = 'unityForVSCode.addMissingUsings';
const TYPING_DELAY_MS = 350;
/** Larger edits are file reloads or formatting, not typing or pasting a snippet. */
const MAX_EDIT_LENGTH = 20_000;

type ProjectFor = (uri: vscode.Uri) => UnityProject | undefined;

function insertUsings(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, namespaces: string[]): void {
  const text = document.getText();
  // One combined edit per line keeps several new directives in sorted order.
  const byLine = new Map<number, string[]>();
  for (const ns of [...new Set(namespaces)].sort()) {
    const insertion = computeUsingInsertion(text, ns, []);
    if (insertion) byLine.set(insertion.line, [...(byLine.get(insertion.line) ?? []), insertion.text]);
  }
  for (const [line, parts] of byLine) {
    // Without existing directives each part ends with a blank separator line; keep only the last one.
    const joined = parts.map((p, i) => (i < parts.length - 1 ? p.replace(/(\r?\n)\r?\n$/, '$1') : p)).join('');
    edit.insert(document.uri, new vscode.Position(line, 0), joined);
  }
}

class ImportCodeActions implements vscode.CodeActionProvider {
  constructor(private readonly projectFor: ProjectFor) {}

  provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const project = this.projectFor(document.uri);
    if (!project?.typesReady) return [];
    const isVisible = project.model.visibleFrom(document.uri.fsPath);
    const missing = findMissingImports(document.getText(), project.types, isVisible);
    const actions: vscode.CodeAction[] = [];
    for (const m of missing) {
      const at = new vscode.Range(document.positionAt(m.reference.start), document.positionAt(m.reference.end));
      if (!at.intersection(range)) continue;
      const diagnostics = context.diagnostics.filter((d) => d.range.intersection(at));
      for (const ns of m.namespaces) {
        const action = new vscode.CodeAction(`Import '${ns}.${m.reference.name}' (using ${ns};)`, vscode.CodeActionKind.QuickFix);
        action.edit = new vscode.WorkspaceEdit();
        insertUsings(action.edit, document, [ns]);
        action.isPreferred = ns === m.namespaces[0];
        action.diagnostics = diagnostics;
        actions.push(action);
      }
    }
    if (actions.length && missing.filter((m) => m.isCertain).length > 1) {
      const all = new vscode.CodeAction('Import all missing types in file', vscode.CodeActionKind.QuickFix);
      all.command = { command: ADD_ALL, title: all.title };
      actions.push(all);
    }
    return actions;
  }
}

/** Adds `using` directives by itself while the user types or pastes code. */
class TypingImporter implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[];
  private pending?: { document: vscode.TextDocument; from: number; to: number };
  private timer?: NodeJS.Timeout;
  /** Directives already inserted per document: one the user removed is not forced back. */
  private readonly inserted = new Map<string, Set<string>>();

  constructor(private readonly projectFor: ProjectFor) {
    this.subscriptions = [
      vscode.workspace.onDidChangeTextDocument((e) => this.onChange(e)),
      vscode.workspace.onDidCloseTextDocument((d) => this.inserted.delete(d.uri.toString())),
    ];
  }

  private onChange(e: vscode.TextDocumentChangeEvent): void {
    const { document, contentChanges } = e;
    if (document.languageId !== 'csharp' || document.uri.scheme !== 'file' || !contentChanges.length) return;
    clearTimeout(this.timer);
    if (e.reason !== undefined || document !== vscode.window.activeTextEditor?.document) {
      this.pending = undefined;
      return;
    }
    let { from, to } = this.pending?.document === document ? this.pending : { from: Infinity, to: -1 };
    for (const c of contentChanges) {
      if (c.text.length > MAX_EDIT_LENGTH) {
        this.pending = undefined;
        return;
      }
      const delta = c.text.length - c.rangeLength;
      if (to >= c.rangeOffset) to = Math.max(to + delta, c.rangeOffset);
      if (from !== Infinity && from > c.rangeOffset) from = Math.max(from + delta, c.rangeOffset);
      from = Math.min(from, c.rangeOffset);
      to = Math.max(to, c.rangeOffset + c.text.length);
    }
    this.pending = { document, from, to };
    this.timer = setTimeout(() => void this.run(), TYPING_DELAY_MS);
  }

  private async run(): Promise<void> {
    const pending = this.pending;
    this.pending = undefined;
    const editor = vscode.window.activeTextEditor;
    if (!pending || !editor || editor.document !== pending.document) return;
    const { document } = pending;
    if (!vscode.workspace.getConfiguration('unityForVSCode', document).get<boolean>('autoImport.enabled', true)) return;
    const project = this.projectFor(document.uri);
    if (!project?.typesReady) return;

    const from = document.offsetAt(document.lineAt(document.positionAt(pending.from).line).range.start);
    const to = document.offsetAt(document.lineAt(document.positionAt(pending.to).line).range.end);
    const caret = document.offsetAt(editor.selection.active);
    const done = this.inserted.get(document.uri.toString()) ?? new Set<string>();
    const missing = findMissingImports(document.getText(), project.types, project.model.visibleFrom(document.uri.fsPath), from, to);
    const namespaces = missing
      .filter((m) => m.isCertain)
      // A name under the caret may still be growing.
      .filter((m) => caret < m.reference.start || caret > m.reference.end)
      .map((m) => m.namespaces[0])
      .filter((ns) => !done.has(ns));
    if (!namespaces.length) return;

    const version = document.version;
    const edit = new vscode.WorkspaceEdit();
    insertUsings(edit, document, namespaces);
    if (document.version !== version || !(await vscode.workspace.applyEdit(edit))) return;
    for (const ns of namespaces) done.add(ns);
    this.inserted.set(document.uri.toString(), done);
    vscode.window.setStatusBarMessage(`$(check) Added ${[...new Set(namespaces)].map((n) => `using ${n};`).join(' ')}`, 4000);
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const s of this.subscriptions) s.dispose();
  }
}

export function registerAutoImport(context: vscode.ExtensionContext, selector: vscode.DocumentSelector, projectFor: ProjectFor): void {
  context.subscriptions.push(
    new TypingImporter(projectFor),
    vscode.languages.registerCodeActionsProvider(selector, new ImportCodeActions(projectFor), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.commands.registerCommand(ADD_ALL, async () => {
      const document = vscode.window.activeTextEditor?.document;
      const project = document && projectFor(document.uri);
      if (!document || !project) return;
      const missing = findMissingImports(document.getText(), project.types, project.model.visibleFrom(document.uri.fsPath));
      const clear = missing.filter((m) => m.isCertain);
      const edit = new vscode.WorkspaceEdit();
      insertUsings(edit, document, clear.map((m) => m.namespaces[0]));
      if (clear.length) await vscode.workspace.applyEdit(edit);
      const names = [...new Set(missing.filter((m) => !clear.includes(m)).map((m) => m.reference.name))];
      if (names.length) void vscode.window.showInformationMessage(`Several namespaces match, use the quick fix on: ${names.join(', ')}`);
      else if (!clear.length) vscode.window.setStatusBarMessage('No missing usings found', 3000);
    }),
  );
}
