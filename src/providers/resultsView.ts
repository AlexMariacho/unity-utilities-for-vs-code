import * as path from 'path';
import * as vscode from 'vscode';
import { compactLine } from '../core/textSearch';

/** One matching line; several matches on it are merged into one row. */
export interface ResultRow {
  uri: vscode.Uri;
  range: vscode.Range;
  lineText: string;
  count: number;
}

type Node = { file: vscode.Uri; rows: ResultRow[] } | ResultRow;

/** Tree with search results or usages in the bottom panel (Rider's "Find" tool window). */
export class ResultsView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  static readonly id = 'unityForVSCode.results';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Node>;
  private files: { file: vscode.Uri; rows: ResultRow[] }[] = [];

  constructor() {
    this.view = vscode.window.createTreeView(ResultsView.id, { treeDataProvider: this, showCollapseAll: true });
    this.view.message = 'Open usages or search results here with the pin button.';
  }

  async show(title: string, rows: ResultRow[]): Promise<void> {
    const groups = new Map<string, { file: vscode.Uri; rows: ResultRow[] }>();
    for (const row of rows) {
      const key = row.uri.toString();
      const group = groups.get(key) ?? { file: row.uri, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
    this.files = [...groups.values()];
    this.view.message = `${title}: ${describeCount(rows)} in ${this.files.length} file${this.files.length === 1 ? '' : 's'}`;
    this.changed.fire();
    await vscode.commands.executeCommand(`${ResultsView.id}.focus`);
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.files;
    return 'file' in node ? node.rows : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if ('file' in node) {
      const item = new vscode.TreeItem(path.basename(node.file.fsPath), vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = vscode.ThemeIcon.File;
      item.resourceUri = node.file;
      item.description = `${node.rows.length}  ${path.dirname(vscode.workspace.asRelativePath(node.file))}`;
      return item;
    }
    const line = compactLine(node.lineText, node.range.start.character, node.range.end.character - node.range.start.character);
    const item = new vscode.TreeItem({ label: line.text || ' ', highlights: [[line.start, line.end]] });
    item.description = String(node.range.start.line + 1);
    item.tooltip = `${node.uri.fsPath}:${node.range.start.line + 1}`;
    item.command = { command: 'vscode.open', title: 'Open', arguments: [node.uri, { selection: node.range, preview: true }] };
    return item;
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }
}

export function describeCount(rows: ResultRow[]): string {
  const n = rows.reduce((sum, r) => sum + r.count, 0);
  return n === 1 ? '1 match' : `${n} matches`;
}
