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
import { registerReferences } from './providers/references';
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

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  registerFolderDependencies(context);
  registerReferences(context);
  const log = vscode.window.createOutputChannel('Unity Utilities for VS Code');
  const projects = findUnityRoots().map((root) => new UnityProject(root, log));
  context.subscriptions.push(log, ...projects);
  await vscode.commands.executeCommand('setContext', 'unityForVSCode.hasProjects', projects.length > 0);
  if (!projects.length) return;

  registerNewUnityFiles(context, projects.map((project) => project.root));

  const projectFor = (uri: vscode.Uri) => projects.find((p) => p.contains(uri.fsPath));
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
