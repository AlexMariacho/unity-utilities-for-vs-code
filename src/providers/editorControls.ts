import * as path from 'path';
import * as vscode from 'vscode';
import { linkifyStack } from '../core/console';
import { UnityLog } from '../services/unityBridge';
import { UnityProject } from '../services/unityProject';

/**
 * Status bar, Play/Pause/Step/Refresh commands, Unity console forwarding and
 * asset refresh on save — everything that talks to the Unity Editor directly.
 */
export function registerEditorControls(context: vscode.ExtensionContext, projects: UnityProject[]): void {
  const console = vscode.window.createOutputChannel('Unity Console');
  const connection = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 9);
  const play = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 8);
  const pause = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 7);
  context.subscriptions.push(console, connection, play, pause);

  /** Project of the active editor if connected, otherwise the first connected project. */
  const target = (): UnityProject | undefined => {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const active = uri && projects.find((p) => p.contains(uri.fsPath));
    return active?.bridge.connected ? active : projects.find((p) => p.bridge.connected);
  };

  const update = () => {
    const p = target();
    if (!p) {
      connection.text = '$(debug-disconnect) Unity';
      connection.tooltip = 'Unity Editor is not connected.\nInstall the VS Code Bridge package (unity-package) in the project and open it in Unity.';
      connection.command = undefined;
      connection.show();
      play.hide();
      pause.hide();
      return;
    }
    const s = p.bridge.state;
    connection.text = s?.isCompiling ? '$(sync~spin) Unity' : '$(plug) Unity';
    connection.tooltip = `Connected to Unity ${p.bridge.unityVersion ?? ''} — ${path.basename(p.root)}\nClick to show the Unity console`;
    connection.command = 'unityForVSCode.showConsole';
    connection.show();
    play.text = s?.isPlaying ? '$(debug-stop)' : '$(play)';
    play.tooltip = s?.isPlaying ? 'Stop Play Mode in Unity' : 'Enter Play Mode in Unity';
    play.command = 'unityForVSCode.play';
    play.show();
    pause.text = '$(debug-pause)';
    pause.tooltip = s?.isPaused ? 'Resume (paused)' : 'Pause';
    pause.backgroundColor = s?.isPaused ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    pause.command = 'unityForVSCode.pause';
    pause.show();
  };

  const send = (method: string) => async () => {
    const p = target();
    if (!p) {
      void vscode.window.showWarningMessage('Unity Editor is not connected.');
      return;
    }
    try {
      await p.bridge.request(method);
    } catch (err) {
      void vscode.window.showWarningMessage(`Unity: ${err instanceof Error ? err.message : err}`);
    }
  };

  const onLog = (p: UnityProject) => (log: UnityLog) => {
    if (!vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('console.enabled', true)) return;
    const time = new Date().toLocaleTimeString();
    console.appendLine(`[${time}] [${log.type}] ${linkifyStack(log.message, p.root)}`);
    if (log.type !== 'Log' && log.stackTrace) console.appendLine(linkifyStack(log.stackTrace.trimEnd(), p.root).replace(/^/gm, '    '));
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('unityForVSCode.play', send('play')),
    vscode.commands.registerCommand('unityForVSCode.pause', send('pause')),
    vscode.commands.registerCommand('unityForVSCode.step', send('step')),
    vscode.commands.registerCommand('unityForVSCode.refreshAssets', send('refresh')),
    vscode.commands.registerCommand('unityForVSCode.showConsole', () => console.show(true)),
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('bridge.refreshOnSave', true)) return;
      if (!/\.(cs|shader|hlsl|cginc|compute|uss|uxml|asmdef)$/i.test(doc.fileName)) return;
      const p = projects.find((x) => x.contains(doc.uri.fsPath));
      // Refreshing during Play Mode would recompile and break the running game.
      if (p?.bridge.connected && !p.bridge.state?.isPlaying) void p.bridge.request('refresh').catch(() => undefined);
    }),
    ...projects.flatMap((p) => [p.bridge.onDidChangeConnection(update), p.bridge.onDidChangeState(update), p.bridge.onLog(onLog(p))]),
  );
  update();
}
