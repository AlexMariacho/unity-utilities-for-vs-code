import * as vscode from 'vscode';
import { namespaceAt, scanCSharp, stripNonCode } from '../core/csharpSource';
import { pathKey } from '../core/csproj';
import { fuzzyMatches } from '../core/fuzzy';
import { IndexedType, enclosingNamespaces } from '../core/typeIndex';
import { computeUsingInsertion } from '../core/usingInsert';
import { hasCSharpServer } from '../services/csharpServer';
import { UnityProject } from '../services/unityProject';

const MAX_ITEMS = 400;

const KIND: Record<IndexedType['kind'], vscode.CompletionItemKind> = {
  class: vscode.CompletionItemKind.Class,
  record: vscode.CompletionItemKind.Class,
  struct: vscode.CompletionItemKind.Struct,
  interface: vscode.CompletionItemKind.Interface,
  enum: vscode.CompletionItemKind.Enum,
  delegate: vscode.CompletionItemKind.Function,
};

/**
 * Suggests types from every assembly and source file visible to the document (like Rider's
 * import completion) and adds the missing `using` directive when an item is accepted.
 */
export class TypeCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly projectFor: (uri: vscode.Uri) => UnityProject | undefined) {}

  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionList | undefined {
    const config = vscode.workspace.getConfiguration('unityForVSCode', document);
    if (!config.get<boolean>('typeCompletion.enabled', true)) return undefined;
    const project = this.projectFor(document.uri);
    if (!project?.typesReady) return undefined;

    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*/);
    if (!wordRange || wordRange.start.character === position.character) return undefined;
    const word = document.getText(new vscode.Range(wordRange.start, position));
    const line = document.lineAt(position).text;
    const before = line.slice(0, wordRange.start.character);
    // Member access, using directives, numbers and declarations of new names are not type positions.
    if (/[.\d]\s*$/.test(before) || /^\s*(global\s+)?using\b/.test(line) || /\b(namespace|class|struct|interface|enum|record)\s+$/.test(before)) {
      return undefined;
    }

    const text = document.getText();
    const offset = document.offsetAt(position);
    const clean = stripNonCode(text);
    if (clean[offset - 1] !== text[offset - 1]) return undefined; // inside a comment or literal

    const info = scanCSharp(text);
    const imported = new Set([...info.usings, ...enclosingNamespaces(namespaceAt(info, offset))]);
    const includeImported = config.get<boolean>('typeCompletion.includeImported', false) || !hasCSharpServer();
    const isVisible = project.model.visibleFrom(document.uri.fsPath);
    const self = pathKey(document.uri.fsPath);

    const seen = new Set<string>();
    const items: vscode.CompletionItem[] = [];
    let incomplete = false;
    for (const t of project.types.all()) {
      if (!fuzzyMatches(word, t.name)) continue;
      if (t.origin === self) continue;
      if (!includeImported && imported.has(t.namespace)) continue;
      if (!isVisible(t)) continue;
      const id = `${t.fullName}\`${t.arity}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (items.length >= MAX_ITEMS) {
        incomplete = true;
        break;
      }
      items.push(this.toItem(t, text, info.usings, imported, new vscode.Range(wordRange.start, position)));
    }
    return new vscode.CompletionList(items, incomplete);
  }

  private toItem(t: IndexedType, text: string, usings: string[], imported: Set<string>, range: vscode.Range): vscode.CompletionItem {
    const generic = t.arity ? `<${','.repeat(t.arity - 1)}>` : undefined;
    const item = new vscode.CompletionItem({ label: t.name, detail: generic, description: t.namespace || '(global)' }, KIND[t.kind]);
    item.range = range;
    item.filterText = t.name;
    item.insertText = t.name;
    // After locally visible symbols from the C# server, before nothing in particular.
    item.sortText = `${t.name.toLowerCase()}~${t.namespace}`;
    item.detail = `${t.kind} ${t.fullName}${generic ?? ''} — ${t.originLabel}`;
    if (!imported.has(t.namespace)) {
      const insertion = computeUsingInsertion(text, t.namespace, usings);
      if (insertion) {
        item.additionalTextEdits = [vscode.TextEdit.insert(new vscode.Position(insertion.line, 0), insertion.text)];
        item.documentation = new vscode.MarkdownString(`Adds \`using ${t.namespace};\``);
      }
    }
    return item;
  }
}
