import * as path from 'path';
import * as vscode from 'vscode';
import { compactLine } from '../core/textSearch';
import { MAX_RESULTS, SearchRequest, SearchService } from '../services/searchService';
import { UnityProject } from '../services/unityProject';
import { ResultRow, ResultsView } from './resultsView';

const STATE = 'findInFiles.request';
const PREVIEW_CONTEXT = 40;

type FromWebview =
  | { type: 'ready' }
  | { type: 'search'; id: number; request: SearchRequest }
  | { type: 'preview'; index: number }
  | { type: 'open'; index: number }
  | { type: 'openInView' }
  | { type: 'browse' }
  | { type: 'pin'; pinned: boolean }
  | { type: 'close' };

const DEFAULTS: SearchRequest = {
  query: '',
  matchCase: false,
  wholeWord: false,
  regex: false,
  scope: 'solution',
  mask: '',
  includeNonSolution: false,
};

/** Rider-like "Find in Files" window. */
class FindInFiles implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private rows: ResultRow[] = [];
  private query = '';
  private pinned = false;
  private latest = 0;
  private activeFile?: string;
  private directory?: string;
  private initialQuery?: string;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly projects: UnityProject[],
    private readonly search: SearchService,
    private readonly results: ResultsView,
  ) {}

  show(folder?: vscode.Uri): void {
    const editor = vscode.window.activeTextEditor;
    if (editor?.document.uri.scheme === 'file') this.activeFile = editor.document.uri.fsPath;
    const selected = editor && !editor.selection.isEmpty && editor.selection.isSingleLine ? editor.document.getText(editor.selection) : undefined;
    this.initialQuery = selected;
    this.directory = folder?.fsPath ?? (this.activeFile && path.dirname(this.activeFile)) ?? this.directory;
    if (this.panel) {
      this.panel.reveal(undefined, false);
      this.sendInit(folder !== undefined);
      return;
    }
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('unityForVSCode.findInFiles', 'Find in Files', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [media],
    });
    this.panel = panel;
    this.pinned = false;
    panel.webview.onDidReceiveMessage((m: FromWebview) => void this.onMessage(m, folder !== undefined));
    panel.onDidDispose(() => {
      this.latest++;
      this.panel = undefined;
    });
    panel.webview.html = this.html(panel.webview, media);
  }

  private project(): UnityProject {
    return this.projects.find((p) => this.activeFile && p.contains(this.activeFile)) ?? this.projects[0];
  }

  private sendInit(inFolder: boolean): void {
    const request = { ...DEFAULTS, ...this.context.workspaceState.get<Partial<SearchRequest>>(STATE) };
    if (this.initialQuery !== undefined) request.query = this.initialQuery;
    if (inFolder) request.scope = 'directory';
    request.directory = this.directory ?? path.join(this.project().root, 'Assets');
    const owner = this.activeFile ? this.project().model.ownerOf(this.activeFile) : undefined;
    void this.panel?.webview.postMessage({ type: 'init', request, projectName: owner?.assemblyName, pinned: this.pinned });
  }

  private async onMessage(message: FromWebview, inFolder: boolean): Promise<void> {
    switch (message.type) {
      case 'ready':
        // RSCode leaves the keyboard in the previous editor when the panel is created: hand it over once the page is up.
        this.panel?.reveal(undefined, false);
        return this.sendInit(inFolder);
      case 'search':
        return this.runSearch(message.id, message.request);
      case 'preview':
        return this.preview(message.index);
      case 'open': {
        const row = this.rows[message.index];
        if (!row) return;
        if (!this.pinned) this.panel?.dispose();
        await vscode.window.showTextDocument(row.uri, { selection: row.range, preview: true });
        return;
      }
      case 'openInView': {
        if (!this.rows.length) return;
        const { rows, query } = this;
        if (!this.pinned) this.panel?.dispose();
        return this.results.show(`"${query}"`, rows);
      }
      case 'browse': {
        const picked = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: false,
          defaultUri: vscode.Uri.file(this.directory ?? this.project().root),
        });
        if (picked?.[0]) {
          this.directory = picked[0].fsPath;
          await this.panel?.webview.postMessage({ type: 'directory', directory: this.directory });
        }
        return;
      }
      case 'pin':
        this.pinned = message.pinned;
        return;
      case 'close':
        this.panel?.dispose();
    }
  }

  private async runSearch(id: number, request: SearchRequest): Promise<void> {
    this.latest = id;
    this.query = request.query;
    const { directory, ...saved } = request;
    if (directory) this.directory = directory;
    void this.context.workspaceState.update(STATE, saved);
    const isCancelled = () => this.latest !== id;
    if (!request.query) {
      this.rows = [];
      await this.panel?.webview.postMessage({ type: 'results', id, rows: [], matches: 0, files: 0 });
      return;
    }
    try {
      const { files, truncated } = await this.search.search(this.project(), request, this.activeFile, isCancelled);
      if (isCancelled()) return;
      this.rows = [];
      let matches = 0;
      for (const { file, matches: found } of files) {
        const uri = vscode.Uri.file(file);
        for (const m of found) {
          matches++;
          const last = this.rows[this.rows.length - 1];
          if (last?.uri === uri && last.range.start.line === m.line) {
            last.count++;
            continue;
          }
          this.rows.push({ uri, range: new vscode.Range(m.line, m.character, m.line, m.character + m.length), lineText: m.lineText, count: 1 });
        }
      }
      this.rows.length = Math.min(this.rows.length, MAX_RESULTS);
      const root = this.project().root;
      await this.panel?.webview.postMessage({
        type: 'results',
        id,
        matches,
        truncated,
        files: files.length,
        rows: this.rows.map((r) => ({
          ...compactLine(r.lineText, r.range.start.character, r.range.end.character - r.range.start.character),
          file: path.basename(r.uri.fsPath),
          folder: path.relative(root, path.dirname(r.uri.fsPath)).split(path.sep).join('/'),
          line: r.range.start.line + 1,
        })),
      });
    } catch (err) {
      if (!isCancelled()) await this.panel?.webview.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
    }
  }

  private async preview(index: number): Promise<void> {
    const row = this.rows[index];
    if (!row) return;
    try {
      const document = await vscode.workspace.openTextDocument(row.uri);
      const target = row.range.start.line;
      const first = Math.max(0, target - PREVIEW_CONTEXT);
      const last = Math.min(document.lineCount - 1, target + PREVIEW_CONTEXT);
      const lines: string[] = [];
      for (let k = first; k <= last; k++) lines.push(document.lineAt(k).text.slice(0, 500));
      await this.panel?.webview.postMessage({
        type: 'preview',
        index,
        path: vscode.workspace.asRelativePath(row.uri),
        first: first + 1,
        target: target + 1,
        start: row.range.start.character,
        end: row.range.end.character,
        lines,
      });
    } catch {
      // The file disappeared; the next search drops it.
    }
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
<link rel="stylesheet" href="${uri('findInFiles.css')}">
<title>Find in Files</title>
</head>
<body>
<header>
  <h1>Find in Files</h1><span id="summary" role="status"></span>
  <label><input type="checkbox" id="maskOn"> File mask:</label>
  <input type="text" id="mask" value="*.cs" list="masks" aria-label="File mask" spellcheck="false">
  <datalist id="masks"><option value="*.cs"><option value="*.shader,*.hlsl,*.cginc"><option value="*.asmdef"><option value="*.prefab"><option value="*.unity"><option value="*.uxml,*.uss"><option value="*.json"></datalist>
  <button id="pin" class="toggle" aria-pressed="false" title="Keep the window open after opening a result">Pin</button>
</header>
<div class="query">
  <input type="text" id="query" aria-label="Search query" placeholder="Search" spellcheck="false" autocomplete="off">
  <button id="matchCase" class="toggle" aria-pressed="false" title="Match case (Alt+C)">Cc</button>
  <button id="wholeWord" class="toggle" aria-pressed="false" title="Words (Alt+W)">W</button>
  <button id="regex" class="toggle" aria-pressed="false" title="Regex (Alt+X)">.*</button>
</div>
<div class="scopes" role="radiogroup" aria-label="Search scope">
  <button class="scope" role="radio" data-scope="solution" title="Alt+U">Sol<u>u</u>tion</button>
  <button class="scope" role="radio" data-scope="project" title="Assembly of the current file (Alt+P)"><u>P</u>roject</button>
  <button class="scope" role="radio" data-scope="directory" title="Alt+D"><u>D</u>irectory</button>
  <button class="scope" role="radio" data-scope="scope" title="Alt+S"><u>S</u>cope</button>
  <span id="projectName"></span>
  <select id="scopeKind" aria-label="Scope"><option value="openFiles">Open Files</option><option value="currentFile">Current File</option></select>
  <label id="nonSolutionLabel"><input type="checkbox" id="nonSolution"> Include non-solution items</label>
</div>
<div id="directoryRow"><input type="text" id="directory" aria-label="Directory" spellcheck="false"><button id="browse" title="Choose a folder">…</button></div>
<main>
  <div id="empty">Type search query to find in files</div>
  <div id="list" role="listbox" aria-label="Results" tabindex="-1"></div>
</main>
<section id="preview" aria-label="Preview"><div id="previewPath"></div><pre id="code"></pre></section>
<footer><span class="hint">Enter: open · Esc: close</span><span class="hint">Ctrl+Enter</span><button id="openInView">Open in Find Window</button></footer>
<script src="${uri('findInFiles.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

export function registerFindInFiles(context: vscode.ExtensionContext, projects: UnityProject[], search: SearchService, results: ResultsView): void {
  const find = new FindInFiles(context, projects, search, results);
  context.subscriptions.push(
    find,
    vscode.commands.registerCommand('unityForVSCode.findInFiles', () => find.show()),
    vscode.commands.registerCommand('unityForVSCode.findInFolder', (uri?: vscode.Uri) => find.show(uri instanceof vscode.Uri ? uri : undefined)),
  );
}
