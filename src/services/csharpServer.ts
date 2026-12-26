import * as vscode from 'vscode';

/** Extensions that provide C# navigation and diagnostics, by marketplace id. */
const SERVERS = ['ms-dotnettools.csharp', 'muhammad-sammy.csharp', 'anysphere.csharp', 'jetbrains.resharper-code'];
const DISMISSED = 'csharpServerPromptDismissed';

export function hasCSharpServer(): boolean {
  return SERVERS.some((id) => vscode.extensions.getExtension(id));
}

/** Microsoft's extension is licensed for and published to Microsoft's editors only; forks use the free build on Open VSX. */
function recommendedServer(): string {
  return /^Visual Studio Code/.test(vscode.env.appName) ? 'ms-dotnettools.csharp' : 'muhammad-sammy.csharp';
}

/** Offers to install a C# language server: without one the editor has no definitions, references or errors. */
export async function suggestCSharpServer(context: vscode.ExtensionContext, force = false): Promise<void> {
  if (hasCSharpServer()) {
    if (force) void vscode.window.showInformationMessage('Unity: a C# language server is already installed.');
    return;
  }
  if (!force && context.globalState.get<boolean>(DISMISSED)) return;
  const id = recommendedServer();
  const install = 'Install';
  const never = "Don't Ask Again";
  const answer = await vscode.window.showInformationMessage(
    `${vscode.env.appName} has no C# language server, so go to definition, references and errors are unavailable. Install "${id}"? It needs the .NET SDK.`,
    install,
    never,
  );
  if (answer === never) await context.globalState.update(DISMISSED, true);
  if (answer !== install) return;
  try {
    await vscode.commands.executeCommand('workbench.extensions.installExtension', id);
  } catch (err) {
    void vscode.window.showErrorMessage(`Could not install ${id}: ${err instanceof Error ? err.message : err}`);
    await vscode.commands.executeCommand('workbench.extensions.search', id);
  }
}
