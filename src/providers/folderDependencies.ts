import * as path from 'path';
import * as vscode from 'vscode';
import { dependencyEdges, DependencyEdge, escapeHtml } from '../core/dependencyGraph';

const COMMAND = 'unityForVSCode.showFolderDependencies';
const typeKinds = new Set([vscode.SymbolKind.Class, vscode.SymbolKind.Interface, vscode.SymbolKind.Struct, vscode.SymbolKind.Enum]);

export function registerFolderDependencies(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand(COMMAND, async (folder?: vscode.Uri) => {
    if (!vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('folderDependencies.enabled', false)) return;
    if (!folder || folder.scheme !== 'file') {
      void vscode.window.showWarningMessage('Select a local folder in Explorer.');
      return;
    }
    try {
      if (!((await vscode.workspace.fs.stat(folder)).type & vscode.FileType.Directory)) throw new Error('Not a folder');
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Building C# folder dependencies', cancellable: true }, async (progress, token) => {
        const files = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.cs'), null)).sort((a, b) => a.toString().localeCompare(b.toString()));
        if (token.isCancellationRequested) return;
        if (!files.length) {
          void vscode.window.showInformationMessage('No C# files found in this folder.');
          return;
        }
        const refs: DependencyEdge[] = [];
        const fileKeys = new Set(files.map((file) => file.toString()));
        let symbolResponses = 0;
        let referenceResponses = 0;
        let declarations = 0;
        let failures = 0;
        for (let i = 0; i < files.length; i++) {
          if (token.isCancellationRequested) return;
          const file = files[i];
          progress.report({ message: `${i + 1}/${files.length}: ${path.relative(folder.fsPath, file.fsPath)}` });
          try {
            await vscode.workspace.openTextDocument(file);
            if (token.isCancellationRequested) return;
            const symbols = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined>('vscode.executeDocumentSymbolProvider', file);
            if (symbols === undefined || symbols === null) { failures++; continue; }
            symbolResponses++;
            const positions: vscode.Position[] = [];
            const visit = (items: (vscode.DocumentSymbol | vscode.SymbolInformation)[]) => {
              for (const symbol of items) {
                if ('selectionRange' in symbol) {
                  if (typeKinds.has(symbol.kind)) positions.push(symbol.selectionRange.start);
                  visit(symbol.children);
                } else if (typeKinds.has(symbol.kind) && symbol.location.uri.toString() === file.toString()) {
                  positions.push(symbol.location.range.start);
                }
              }
            };
            visit(symbols);
            declarations += positions.length;
            for (const position of positions) {
              if (token.isCancellationRequested) return;
              const locations = await vscode.commands.executeCommand<vscode.Location[] | undefined>('vscode.executeReferenceProvider', file, position);
              if (locations == null) { failures++; continue; }
              referenceResponses++;
              for (const location of locations) {
                const from = location.uri.toString();
                if (fileKeys.has(from)) refs.push({ from, to: file.toString() });
              }
            }
          } catch {
            failures++;
          }
        }
        if (token.isCancellationRequested) return;
        if (!symbolResponses || (declarations > 0 && !referenceResponses)) {
          void vscode.window.showWarningMessage('C# symbols or references are unavailable. Install or enable a C# language server and wait for it to load the project.');
          return;
        }
        if (!declarations) void vscode.window.showInformationMessage('No supported C# type declarations found. If this is unexpected, check that the C# language server is running and the project is loaded.');
        if (failures) void vscode.window.showWarningMessage(`${failures} C# analysis operation(s) failed or returned no result; the dependency diagram may be incomplete.`);
        const edges = dependencyEdges(files.map((file) => file.toString()), refs);
        const panel = vscode.window.createWebviewPanel('unityFolderDependencies', `C# Dependencies: ${path.basename(folder.fsPath)}`, vscode.ViewColumn.Active, { enableScripts: false });
        panel.webview.html = renderGraph(folder, files, edges);
      });
    } catch (error) {
      void vscode.window.showErrorMessage(`Cannot build C# dependencies: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
}

function renderGraph(folder: vscode.Uri, files: vscode.Uri[], edges: DependencyEdge[]): string {
  const indexes = new Map(files.map((file, i) => [file.toString(), i]));
  const height = Math.max(100, files.length * 52 + 30);
  const nodes = files.map((file, i) => {
    const name = escapeHtml(path.relative(folder.fsPath, file.fsPath));
    const y = 20 + i * 52;
    return `<rect x="20" y="${y}" width="350" height="32" rx="4"/><text x="30" y="${y + 21}">${name}</text><rect x="630" y="${y}" width="350" height="32" rx="4"/><text x="640" y="${y + 21}">${name}</text>`;
  }).join('');
  const lines = edges.map(({ from, to }) => {
    const y1 = 36 + indexes.get(from)! * 52;
    const y2 = 36 + indexes.get(to)! * 52;
    return `<path d="M 370 ${y1} C 480 ${y1}, 520 ${y2}, 630 ${y2}" marker-end="url(#arrow)"/>`;
  }).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{color:var(--vscode-foreground);font-family:var(--vscode-font-family)} svg{min-width:1000px} rect{fill:var(--vscode-editor-background);stroke:var(--vscode-foreground)} text{fill:var(--vscode-foreground);font-size:12px} path{fill:none;stroke:var(--vscode-textLink-foreground);opacity:.65} marker path{fill:var(--vscode-textLink-foreground);stroke:none}</style></head><body><h2>C# file dependencies</h2><p>Using file → declaring file. ${edges.length} dependencies; ${files.length} files.${edges.length ? '' : ' No dependencies found.'}</p><p>Using files (left) → declarations (right)</p><svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}" role="img" aria-label="File dependency diagram"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>${lines}${nodes}</svg></body></html>`;
}
