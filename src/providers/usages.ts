import * as path from 'path';
import * as vscode from 'vscode';
import { namespaceAt, scanCSharp, stripNonCode } from '../core/csharpSource';
import { buildSearchPattern, compactLine, findMatches } from '../core/textSearch';
import { UNITY_MESSAGES } from '../core/unityMessages';
import { hasCSharpServer } from '../services/csharpServer';
import { SearchService } from '../services/searchService';
import { UnityProject } from '../services/unityProject';
import { ResultRow, ResultsView } from './resultsView';

const SHOW_USAGES = 'unityForVSCode.showReferences';
type ProjectFor = (uri: vscode.Uri) => UnityProject | undefined;

class UsageLens extends vscode.CodeLens {
  constructor(range: vscode.Range, readonly uri: vscode.Uri, command?: vscode.Command) {
    super(range, command);
  }
}

/** All references except the declaration at `position` itself. */
async function findReferences(uri: vscode.Uri, position: vscode.Position): Promise<vscode.Location[]> {
  const found = (await vscode.commands.executeCommand<vscode.Location[] | undefined>('vscode.executeReferenceProvider', uri, position)) ?? [];
  const seen = new Set<string>();
  return found.filter((l) => {
    const key = `${l.uri.toString()}#${l.range.start.line}:${l.range.start.character}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return !(l.uri.toString() === uri.toString() && l.range.contains(position));
  });
}

/** "N usages" above types, methods and properties. */
class UsagesCodeLensProvider implements vscode.CodeLensProvider<UsageLens>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;
  private readonly subscriptions: vscode.Disposable[];
  private timer?: NodeJS.Timeout;
  /** The server answers with nothing until the solution is loaded, so empty results are asked for again. */
  private sawEmpty = false;

  constructor(private readonly projectFor: ProjectFor) {
    this.subscriptions = [
      vscode.languages.onDidChangeDiagnostics((e) => {
        if (!this.sawEmpty || !e.uris.some((u) => u.path.endsWith('.cs'))) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.sawEmpty = false;
          this.changed.fire();
        }, 2000);
      }),
      vscode.workspace.onDidSaveTextDocument((d) => d.languageId === 'csharp' && this.changed.fire()),
      vscode.extensions.onDidChange(() => this.changed.fire()),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('unityForVSCode.references') && this.changed.fire()),
    ];
  }

  provideCodeLenses(document: vscode.TextDocument): UsageLens[] {
    const enabled = vscode.workspace.getConfiguration('unityForVSCode', document).get<boolean>('references.enabled', true);
    if (!enabled || !hasCSharpServer()) return [];
    const info = scanCSharp(document.getText());
    const project = this.projectFor(document.uri);
    const lenses: UsageLens[] = [];
    const add = (offset: number, length: number, command?: vscode.Command) =>
      lenses.push(new UsageLens(new vscode.Range(document.positionAt(offset), document.positionAt(offset + length)), document.uri, command));
    for (const type of info.types) {
      add(type.nameOffset, type.name.length);
      const bases =
        project && type.kind === 'class' && type.baseTypes.length
          ? project.types.unityBasesOf(type.baseTypes[0], info.usings, namespaceAt(info, type.nameOffset))
          : [];
      const messages = new Set(bases.flatMap((b) => UNITY_MESSAGES[b].map((m) => m.name)));
      for (const member of type.members) {
        if (member.kind === 'field') continue;
        const isMessage = member.kind === 'method' && messages.has(member.name);
        add(member.nameOffset, member.name.length, isMessage ? { title: 'Unity event function', command: '' } : undefined);
      }
    }
    return lenses;
  }

  async resolveCodeLens(lens: UsageLens): Promise<UsageLens> {
    const { start } = lens.range;
    const count = (await findReferences(lens.uri, start)).length;
    if (!count) this.sawEmpty = true;
    lens.command = {
      title: count === 0 ? 'no usages' : count === 1 ? '1 usage' : `${count} usages`,
      command: count ? SHOW_USAGES : '',
      arguments: [lens.uri, start],
    };
    return lens;
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.changed.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}

/** Merges matches into one row per line, the current file first. */
async function toRows(locations: vscode.Location[], current: vscode.Uri): Promise<ResultRow[]> {
  const byFile = new Map<string, vscode.Location[]>();
  for (const l of locations) byFile.set(l.uri.toString(), [...(byFile.get(l.uri.toString()) ?? []), l]);
  const order = [...byFile.keys()].sort((a, b) => Number(b === current.toString()) - Number(a === current.toString()) || a.localeCompare(b));
  const groups = await Promise.all(
    order.map(async (key) => {
      const list = byFile.get(key)!.sort((a, b) => a.range.start.compareTo(b.range.start));
      const document = await vscode.workspace.openTextDocument(list[0].uri).then((d) => d, () => undefined);
      const rows: ResultRow[] = [];
      for (const { uri, range } of list) {
        const last = rows[rows.length - 1];
        if (last?.range.start.line === range.start.line) last.count++;
        else rows.push({ uri, range, count: 1, lineText: document && range.start.line < document.lineCount ? document.lineAt(range.start.line).text : '' });
      }
      return rows;
    }),
  );
  return groups.flat();
}

function open(row: ResultRow): Thenable<unknown> {
  return vscode.window.showTextDocument(row.uri, { selection: row.range });
}

/** Rider-like popup: one line per usage, type to filter, no code preview. */
function showPopup(title: string, rows: ResultRow[], results: ResultsView): void {
  const picker = vscode.window.createQuickPick<vscode.QuickPickItem & { row: ResultRow }>();
  picker.title = title;
  picker.placeholder = 'Type to filter';
  picker.matchOnDescription = true;
  picker.buttons = [{ iconPath: new vscode.ThemeIcon('pin'), tooltip: 'Open in Find Window' }];
  picker.items = rows.map((row) => {
    const { text } = compactLine(row.lineText, row.range.start.character, row.range.end.character - row.range.start.character, 140);
    return {
      row,
      label: `${path.basename(row.uri.fsPath)}:${row.range.start.line + 1}`,
      description: text + (row.count > 1 ? `  (×${row.count})` : ''),
    };
  });
  picker.onDidAccept(() => {
    const row = picker.selectedItems[0]?.row;
    picker.hide();
    if (row) void open(row);
  });
  picker.onDidTriggerButton(() => {
    picker.hide();
    void results.show(title, rows);
  });
  picker.onDidHide(() => picker.dispose());
  picker.show();
}

export function registerUsages(
  context: vscode.ExtensionContext,
  selector: vscode.DocumentSelector,
  projectFor: ProjectFor,
  search: SearchService,
  results: ResultsView,
): void {
  const lenses = new UsagesCodeLensProvider(projectFor);
  let request = 0;

  /** Whole-word matches in code, for editors without a C# language server. */
  const findByName = async (project: UnityProject, name: string, uri: vscode.Uri, position: vscode.Position): Promise<vscode.Location[]> => {
    const pattern = buildSearchPattern({ query: name, matchCase: true, wholeWord: true, regex: false });
    const locations: vscode.Location[] = [];
    await search.forEachText(project.scripts(), async (file, text) => {
      if (!text.includes(name)) return;
      const target = vscode.Uri.file(file);
      for (const m of findMatches(stripNonCode(text), pattern, 1000)) {
        const range = new vscode.Range(m.line, m.character, m.line, m.character + m.length);
        if (target.fsPath.toLowerCase() !== uri.fsPath.toLowerCase() || !range.contains(position)) locations.push(new vscode.Location(target, range));
      }
    });
    return locations;
  };

  context.subscriptions.push(
    lenses,
    vscode.languages.registerCodeLensProvider(selector, lenses),
    vscode.commands.registerCommand(SHOW_USAGES, async (uriArg?: vscode.Uri, positionArg?: vscode.Position) => {
      const editor = vscode.window.activeTextEditor;
      const fromLens = uriArg instanceof vscode.Uri && positionArg !== undefined;
      const uri = fromLens ? uriArg : editor?.document.uri;
      const position = fromLens ? new vscode.Position(positionArg.line, positionArg.character) : editor?.selection.active;
      if (!uri || !position) return;
      const current = ++request;
      const document = await vscode.workspace.openTextDocument(uri);
      const word = document.getWordRangeAtPosition(position);
      if (!word) return;
      const name = document.getText(word);
      const project = projectFor(uri);
      const byName = !hasCSharpServer() && !!project;
      try {
        const rows = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Searching usages of ${name}…` }, async () =>
          toRows(byName ? await findByName(project, name, uri, position) : await findReferences(uri, position), uri),
        );
        if (current !== request) return;
        if (!rows.length) vscode.window.setStatusBarMessage(`$(info) No usages of ${name}`, 4000);
        else if (rows.length === 1 && !byName) await open(rows[0]);
        else showPopup(`${byName ? 'Occurrences by name (no C# server)' : 'Usages'} of ${name}`, rows, results);
      } catch (err) {
        void vscode.window.showErrorMessage(`Usage search failed: ${err instanceof Error ? err.message : err}`);
      }
    }),
  );
}
