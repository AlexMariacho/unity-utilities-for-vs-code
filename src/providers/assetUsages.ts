import * as path from 'path';
import * as vscode from 'vscode';
import { namespaceAt, scanCSharp } from '../core/csharpSource';
import { AssetUsageItem, UnityProject } from '../services/unityProject';

export const SHOW_ASSET_USAGES = 'unityForVSCode.showAssetUsages';

const SERIALIZABLE_BASES = ['UnityEngine.MonoBehaviour', 'UnityEngine.ScriptableObject'];
const EDITOR_BASES = ['UnityEditor.Editor', 'UnityEditor.EditorWindow'];

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function summarizeUsages(usages: AssetUsageItem[]): string {
  if (!usages.length) return 'No asset usages';
  const files = (kind: AssetUsageItem['assetKind']) => new Set(usages.filter((u) => u.assetKind === kind).map((u) => u.assetFile)).size;
  const parts = [];
  const scenes = files('scene');
  const prefabs = files('prefab');
  const assets = files('asset');
  if (scenes) parts.push(plural(scenes, 'scene'));
  if (prefabs) parts.push(plural(prefabs, 'prefab'));
  if (assets) parts.push(plural(assets, 'asset'));
  return `Used in ${parts.join(', ')}`;
}

/** Rider-style "Code Vision": shows over a MonoBehaviour/ScriptableObject where it is used in the project's assets. */
export class AssetUsagesCodeLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  constructor(private readonly projectFor: (uri: vscode.Uri) => UnityProject | undefined) {}

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!vscode.workspace.getConfiguration('unityForVSCode', document).get<boolean>('assetUsages.enabled', true)) return [];
    const project = this.projectFor(document.uri);
    if (!project) return [];
    const scriptGuid = project.guidOf(document.uri.fsPath);
    if (!scriptGuid) return [];

    // Unity binds a script asset to the class whose name matches the file name.
    const className = path.basename(document.fileName, '.cs');
    const text = document.getText();
    const info = scanCSharp(text);
    const decl = info.types.find((t) => !t.parent && t.name === className && t.kind === 'class');
    if (!decl || !decl.baseTypes.length) return [];
    const bases = project.types.unityBasesOf(decl.baseTypes[0], info.usings, namespaceAt(info, decl.nameOffset));
    if (!bases.some((b) => SERIALIZABLE_BASES.includes(b)) || bases.some((b) => EDITOR_BASES.includes(b))) return [];

    const pos = document.positionAt(decl.nameOffset);
    const range = new vscode.Range(pos.line, 0, pos.line, 0);
    if (!project.assetsReady) {
      return [new vscode.CodeLens(range, { title: 'Unity: indexing assets…', command: '' })];
    }
    const usages = project.usagesOfScript(scriptGuid);
    return [
      new vscode.CodeLens(range, {
        title: `$(symbol-misc) ${summarizeUsages(usages)}`,
        tooltip: 'Scenes, prefabs and assets that use this script',
        command: usages.length ? SHOW_ASSET_USAGES : '',
        arguments: [document.uri],
      }),
    ];
  }
}

interface UsagePick extends vscode.QuickPickItem {
  usage?: AssetUsageItem;
}

export async function showAssetUsages(project: UnityProject, scriptUri: vscode.Uri): Promise<void> {
  const guid = project.guidOf(scriptUri.fsPath);
  if (!guid) {
    void vscode.window.showInformationMessage('Unity: this file has no .meta file, so Unity does not know it as a script asset.');
    return;
  }
  const usages = project.usagesOfScript(guid);
  if (!usages.length) {
    void vscode.window.showInformationMessage(`Unity: ${path.basename(scriptUri.fsPath)} is not used in any scene, prefab or asset.`);
    return;
  }
  const icon = { scene: '$(globe)', prefab: '$(package)', asset: '$(file)' } as const;
  const picks: UsagePick[] = [];
  for (const kind of ['scene', 'prefab', 'asset'] as const) {
    const group = usages.filter((u) => u.assetKind === kind);
    if (!group.length) continue;
    picks.push({ label: `${kind}s`, kind: vscode.QuickPickItemKind.Separator });
    for (const u of group) {
      picks.push({
        label: `${icon[kind]} ${u.gameObjectPath ?? path.basename(u.assetFile)}`,
        description: path.relative(project.root, u.assetFile),
        detail: u.via.length ? `via prefab ${u.via.join(' → ')}` : undefined,
        usage: u,
      });
    }
  }
  const picked = await vscode.window.showQuickPick(picks, {
    title: `${path.basename(scriptUri.fsPath, '.cs')}: ${summarizeUsages(usages)}`,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked?.usage) return;
  const doc = await vscode.workspace.openTextDocument(picked.usage.assetFile);
  const line = new vscode.Position(picked.usage.line, 0);
  await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, line), preview: true });
}
