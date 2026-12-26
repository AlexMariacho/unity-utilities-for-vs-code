import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  AssetUsagesCodeLensProvider,
  SHOW_ASSET_USAGES,
  SHOW_INSPECTOR_VALUES,
  showAssetUsages,
  showInspectorValues,
} from './providers/assetUsages';
import { registerEditorControls } from './providers/editorControls';
import { EventFunctionCompletionProvider } from './providers/eventFunctionCompletion';
import { TypeCompletionProvider } from './providers/typeCompletion';
import { registerNewUnityFiles } from './providers/newUnityFile';
import { registerFolderDependencies } from './providers/folderDependencies';
import { registerAutoImport } from './providers/autoImport';
import { registerFindInFiles } from './providers/findInFiles';
import { ResultsView } from './providers/resultsView';
import { registerUsages } from './providers/usages';
import { suggestCSharpServer } from './services/csharpServer';
import { SearchService } from './services/searchService';
import { UnityProject } from './services/unityProject';

const CSHARP: vscode.DocumentSelector = { language: 'csharp', scheme: 'file' };

function isUnityProject(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'));
}

/** Unity project roots: workspace folders themselves or up to two directory levels below. */
function findUnityRoots(): string[] {
  const roots: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (isUnityProject(dir)) {
      roots.push(dir);
      return;
    }
    if (depth === 0) return;
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) visit(path.join(dir, e.name), depth - 1);
      }
    } catch {
      // Unreadable folder.
    }
  };
  for (const folder of vscode.workspace.workspaceFolders ?? []) visit(folder.uri.fsPath, 2);
  return roots;
}

function unityRootOf(file: string): string | undefined {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (isUnityProject(dir)) return dir;
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** A script or .sln opened as a single file has no project context: offer to open the whole Unity project, as Rider does. */
function offerProjectFolder(context: vscode.ExtensionContext): void {
  const offered = new Set<string>();
  const check = async (document: vscode.TextDocument | undefined) => {
    if (document?.uri.scheme !== 'file' || !/\.(cs|sln|slnx|csproj)$/i.test(document.fileName)) return;
    const root = unityRootOf(document.fileName);
    if (!root || offered.has(root)) return;
    offered.add(root);
    const open = 'Open Project';
    const answer = await vscode.window.showInformationMessage(
      `"${path.basename(document.fileName)}" belongs to the Unity project "${path.basename(root)}". Open the project folder to enable Unity features?`,
      open,
    );
    if (answer === open) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(root));
  };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((e) => void check(e?.document)));
  void check(vscode.window.activeTextEditor?.document);
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  registerFolderDependencies(context);
  const log = vscode.window.createOutputChannel('Unity Utilities for VS Code');
  const projects = findUnityRoots().map((root) => new UnityProject(root, log));
  context.subscriptions.push(log, ...projects);
  await vscode.commands.executeCommand('setContext', 'unityForVSCode.hasProjects', projects.length > 0);
  context.subscriptions.push(
    vscode.commands.registerCommand('unityForVSCode.installCSharpServer', () => suggestCSharpServer(context, true)),
  );
  if (!projects.length) {
    offerProjectFolder(context);
    return;
  }

  registerNewUnityFiles(context, projects.map((project) => project.root));

  const projectFor = (uri: vscode.Uri) => projects.find((p) => p.contains(uri.fsPath));
  const search = new SearchService();
  const results = new ResultsView();
  context.subscriptions.push(results);
  registerUsages(context, CSHARP, projectFor, search, results);
  registerFindInFiles(context, projects, search, results);
  registerAutoImport(context, CSHARP, projectFor);
  void suggestCSharpServer(context);

  // Types typed into an open script are usable elsewhere before the file is saved.
  const unsaved = new Map<string, NodeJS.Timeout>();
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      const project = document.languageId === 'csharp' && document.isDirty ? projectFor(document.uri) : undefined;
      if (!project) return;
      const file = document.uri.fsPath;
      clearTimeout(unsaved.get(file));
      unsaved.set(file, setTimeout(() => {
        unsaved.delete(file);
        if (!document.isClosed) project.indexSourceText(file, document.getText());
      }, 500));
    }),
    { dispose: () => unsaved.forEach((t) => clearTimeout(t)) },
  );

  const codeLens = new AssetUsagesCodeLensProvider(projectFor);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  status.command = 'unityForVSCode.reindex';
  context.subscriptions.push(status);

  const updateStatus = () => {
    const ready = projects.every((p) => p.typesReady && p.assetsReady);
    const types = projects.reduce((n, p) => n + (p.typesReady ? p.types.size : 0), 0);
    status.text = ready ? `$(symbol-class) Unity` : `$(sync~spin) Unity: indexing…`;
    status.tooltip = `${projects.map((p) => path.basename(p.root)).join(', ')}\n${types} types indexed\nClick to rebuild indexes`;
    status.show();
  };

  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(CSHARP, new EventFunctionCompletionProvider(projectFor)),
    vscode.languages.registerCompletionItemProvider(CSHARP, new TypeCompletionProvider(projectFor)),
    vscode.languages.registerCodeLensProvider(CSHARP, codeLens),
    vscode.commands.registerCommand('unityForVSCode.reindex', async () => {
      updateStatus();
      await Promise.all(projects.map((p) => p.reindex()));
    }),
    vscode.commands.registerCommand(SHOW_ASSET_USAGES, async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      const project = target && projectFor(target);
      if (target && project) await showAssetUsages(project, target);
    }),
    vscode.commands.registerCommand(SHOW_INSPECTOR_VALUES, async (uri: vscode.Uri, field: string, entries) => {
      const project = projectFor(uri);
      if (project) await showInspectorValues(project, field, entries);
    }),
    ...projects.map((p) =>
      p.onDidChange(() => {
        codeLens.refresh();
        updateStatus();
      }),
    ),
    ...projects.map((p) => p.live.onDidChange(() => codeLens.refresh())),
  );

  registerEditorControls(context, projects);
  updateStatus();
  for (const p of projects) {
    p.start().catch((err) => log.appendLine(`[error] ${p.root}: ${err instanceof Error ? err.stack : err}`));
  }
}

export function deactivate(): void {}
