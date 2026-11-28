import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { UnityFileTemplate, unityFileContents, validateClassName, validateNamespace } from '../core/unityFileTemplates';

export function registerNewUnityFiles(context: vscode.ExtensionContext, roots: string[]): void {
  const templates: [string, UnityFileTemplate][] = [
    ['newMonoBehaviour', 'MonoBehaviour'],
    ['newScriptableObject', 'ScriptableObject'],
    ['newEditorWindow', 'EditorWindow'],
  ];

  for (const [command, template] of templates) {
    context.subscriptions.push(vscode.commands.registerCommand(`unityForVSCode.${command}`, async (uri?: vscode.Uri) => {
      if (!uri || uri.scheme !== 'file') return;
      try {
        const stat = await fs.stat(uri.fsPath);
        const directory = stat.isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
        if (!roots.some((root) => {
          const relative = path.relative(root, directory);
          return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
        })) {
          await vscode.window.showErrorMessage('Select a folder or file inside a Unity project.');
          return;
        }

        const namespace = vscode.workspace.getConfiguration('unityForVSCode', vscode.Uri.file(directory)).get<string>('defaultNamespace', '').trim();
        const namespaceError = validateNamespace(namespace);
        if (namespaceError) {
          await vscode.window.showErrorMessage(`Invalid unityForVSCode.defaultNamespace: ${namespaceError}`);
          return;
        }

        const name = await vscode.window.showInputBox({
          title: `New Unity File: ${template}`,
          prompt: 'Enter the class name (without .cs)',
          validateInput: (value) => validateClassName(value, template),
        });
        if (name === undefined || validateClassName(name, template)) return;

        const file = path.join(directory, `${name}.cs`);
        const handle = await fs.open(file, 'wx');
        try {
          await handle.writeFile(unityFileContents(template, name, namespace), 'utf8');
        } finally {
          await handle.close();
        }
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
      } catch (error) {
        const message = (error as NodeJS.ErrnoException).code === 'EEXIST'
          ? 'A file with this name already exists.'
          : error instanceof Error ? error.message : String(error);
        await vscode.window.showErrorMessage(`Could not create Unity file: ${message}`);
      }
    }));
  }
}
