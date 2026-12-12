import * as path from 'path';
import * as vscode from 'vscode';

type Entry = FileEntry | ReferenceEntry;
interface FileEntry { kind: 'file'; uri: vscode.Uri; references: ReferenceEntry[] }
interface ReferenceEntry { kind: 'reference'; location: vscode.Location; text: string }

class ReferencesProvider implements vscode.TreeDataProvider<Entry> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  files: FileEntry[] = [];

  refresh(): void { this.changed.fire(); }
  dispose(): void { this.changed.dispose(); }

  getTreeItem(entry: Entry): vscode.TreeItem {
    if (entry.kind === 'file') {
      const item = new vscode.TreeItem(path.basename(entry.uri.fsPath), vscode.TreeItemCollapsibleState.Expanded);
      item.resourceUri = entry.uri;
      item.description = `${vscode.workspace.asRelativePath(path.dirname(entry.uri.fsPath))} (${entry.references.length})`;
      item.tooltip = entry.uri.fsPath;
      return item;
    }
    const { location, text } = entry;
    const item = new vscode.TreeItem(text || '(empty line)', vscode.TreeItemCollapsibleState.None);
    item.description = `(${location.range.start.line + 1}:${location.range.start.character + 1})`;
    item.tooltip = `${location.uri.fsPath}:${location.range.start.line + 1}:${location.range.start.character + 1}`;
    item.command = { command: 'vscode.open', title: 'Open Reference', arguments: [location.uri, { selection: location.range, preview: true }] };
    return item;
  }

  getChildren(entry?: Entry): Entry[] {
    return entry ? (entry.kind === 'file' ? entry.references : []) : this.files;
  }
}

export function registerReferences(context: vscode.ExtensionContext): void {
  const provider = new ReferencesProvider();
  const view = vscode.window.createTreeView('unityForVSCode.references', { treeDataProvider: provider });
  let request = 0;
  context.subscriptions.push(provider, view, vscode.commands.registerCommand('unityForVSCode.showReferences', async () => {
    if (!vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('references.enabled', false)) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'csharp') return;
    const current = ++request;
    const position = editor.selection.active;
    const range = editor.document.getWordRangeAtPosition(position);
    const name = range ? editor.document.getText(range) : 'symbol';
    view.title = `References: ${name}`;
    view.message = 'Searching...';
    provider.files = [];
    provider.refresh();
    await vscode.commands.executeCommand('unityForVSCode.references.focus');
    try {
      const locations = await vscode.commands.executeCommand<vscode.Location[] | undefined>('vscode.executeReferenceProvider', editor.document.uri, position);
      if (current !== request) return;
      if (locations == null) {
        view.message = 'References unavailable. Check that the C# language server is running.';
        return;
      }
      const groups = new Map<string, FileEntry>();
      const seen = new Set<string>();
      for (const location of locations) {
        const key = `${location.uri.toString()}:${location.range.start.line}:${location.range.start.character}:${location.range.end.line}:${location.range.end.character}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const uri = location.uri.toString();
        let group = groups.get(uri);
        if (!group) { group = { kind: 'file', uri: location.uri, references: [] }; groups.set(uri, group); }
        group.references.push({ kind: 'reference', location, text: '' });
      }
      const files = [...groups.values()].sort((a, b) => a.uri.toString().localeCompare(b.uri.toString()));
      await Promise.all(files.map(async (file) => {
        file.references.sort((a, b) => a.location.range.start.compareTo(b.location.range.start));
        try {
          const document = await vscode.workspace.openTextDocument(file.uri);
          for (const reference of file.references) {
            if (reference.location.range.start.line < document.lineCount) reference.text = document.lineAt(reference.location.range.start.line).text.trim();
          }
        } catch {
          for (const reference of file.references) reference.text = '(preview unavailable)';
        }
      }));
      if (current !== request) return;
      provider.files = files;
      view.message = `${seen.size} reference${seen.size === 1 ? '' : 's'} in ${files.length} file${files.length === 1 ? '' : 's'}`;
      provider.refresh();
    } catch (error) {
      if (current === request) view.message = `Reference search failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }));
}
