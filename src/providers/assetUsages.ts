import * as path from 'path';
import * as vscode from 'vscode';
import { TypeDecl, namespaceAt, scanCSharp } from '../core/csharpSource';
import { findMemberDeclaration, summarizeValues } from '../core/inspector';
import { InspectorValue, LiveInstance } from '../services/unityBridge';
import { AssetUsageItem, UnityProject } from '../services/unityProject';

export const SHOW_ASSET_USAGES = 'unityForVSCode.showAssetUsages';
export const SHOW_INSPECTOR_VALUES = 'unityForVSCode.showInspectorValues';

const SERIALIZABLE_BASES = ['UnityEngine.MonoBehaviour', 'UnityEngine.ScriptableObject'];
const EDITOR_BASES = ['UnityEditor.Editor', 'UnityEditor.EditorWindow'];
/** Prefabs/assets sent to Unity for Inspector values; loading more would stall the editor. */
const MAX_INSPECTED_ASSETS = 20;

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

/** The class Unity binds to a script asset (named after the file) if it is a MonoBehaviour/ScriptableObject. */
function unityScriptClass(project: UnityProject, document: vscode.TextDocument): { decl: TypeDecl; text: string } | undefined {
  const className = path.basename(document.fileName, '.cs');
  const text = document.getText();
  const info = scanCSharp(text);
  const decl = info.types.find((t) => !t.parent && t.name === className && t.kind === 'class');
  if (!decl || !decl.baseTypes.length) return undefined;
  const bases = project.types.unityBasesOf(decl.baseTypes[0], info.usings, namespaceAt(info, decl.nameOffset));
  if (!bases.some((b) => SERIALIZABLE_BASES.includes(b)) || bases.some((b) => EDITOR_BASES.includes(b))) return undefined;
  return { decl, text };
}

/** Prefabs and ScriptableObject assets that contain the script directly. */
function inspectedAssets(project: UnityProject, usages: AssetUsageItem[]): string[] {
  const files = new Set(usages.filter((u) => u.assetKind !== 'scene' && !u.via.length).map((u) => project.assetPath(u.assetFile)));
  return [...files].sort().slice(0, MAX_INSPECTED_ASSETS);
}

/**
 * Rider-style "Code Vision": asset usages over the class (from the YAML index, plus live instances
 * in open scenes when the Unity Editor is connected) and Inspector values over serialized fields.
 */
export class AssetUsagesCodeLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  constructor(private readonly projectFor: (uri: vscode.Uri) => UnityProject | undefined) {}

  refresh(): void {
    this.emitter.fire();
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    if (!vscode.workspace.getConfiguration('unityForVSCode', document).get<boolean>('assetUsages.enabled', true)) return [];
    const project = this.projectFor(document.uri);
    if (!project) return [];
    const scriptGuid = project.guidOf(document.uri.fsPath);
    if (!scriptGuid) return [];
    const script = unityScriptClass(project, document);
    if (!script) return [];

    const pos = document.positionAt(script.decl.nameOffset);
    const range = new vscode.Range(pos.line, 0, pos.line, 0);
    if (!project.assetsReady) {
      return [new vscode.CodeLens(range, { title: 'Unity: indexing assets…', command: '' })];
    }
    const usages = project.usagesOfScript(scriptGuid);
    const scriptPath = project.assetPath(document.uri.fsPath);
    const live = await project.live.findInstances(scriptPath);
    let title = `$(symbol-misc) ${summarizeUsages(usages)}`;
    if (live) title += ` · $(plug) ${plural(live.length, 'instance')} in open scenes`;
    const lenses = [
      new vscode.CodeLens(range, {
        title,
        tooltip: 'Scenes, prefabs and assets that use this script',
        command: usages.length || live?.length ? SHOW_ASSET_USAGES : '',
        arguments: [document.uri],
      }),
    ];

    if (!vscode.workspace.getConfiguration('unityForVSCode', document).get<boolean>('inspectorValues.enabled', true)) return lenses;
    const values = await project.live.inspectorValues(scriptPath, inspectedAssets(project, usages));
    for (const [field, entries] of Object.entries(values ?? {})) {
      if (!entries.length) continue;
      const offset = findMemberDeclaration(script.text, script.decl, field);
      if (offset === undefined) continue;
      const line = document.positionAt(offset).line;
      lenses.push(
        new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: `$(symbol-field) Inspector: ${summarizeValues(entries.map((e) => e.value))}`,
          tooltip: entries
            .slice(0, 10)
            .map((e) => `${e.owner}: ${e.value}`)
            .join('\n'),
          command: SHOW_INSPECTOR_VALUES,
          arguments: [document.uri, field, entries],
        }),
      );
    }
    return lenses;
  }
}

interface UsagePick extends vscode.QuickPickItem {
  usage?: AssetUsageItem;
  live?: LiveInstance;
}

const OPEN_YAML: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('go-to-file'), tooltip: 'Open in YAML' };

async function openYaml(usage: AssetUsageItem): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(usage.assetFile);
  const line = new vscode.Position(usage.line, 0);
  await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, line), preview: true });
}

async function selectInUnity(project: UnityProject, params: Record<string, unknown>): Promise<void> {
  try {
    // Opening a scene may show Unity's "save changes?" dialog, so allow plenty of time.
    await project.bridge.request('select', params, 120000);
  } catch (err) {
    void vscode.window.showWarningMessage(`Unity: ${err instanceof Error ? err.message : err}`);
  }
}

export async function showAssetUsages(project: UnityProject, scriptUri: vscode.Uri): Promise<void> {
  const guid = project.guidOf(scriptUri.fsPath);
  if (!guid) {
    void vscode.window.showInformationMessage('Unity: this file has no .meta file, so Unity does not know it as a script asset.');
    return;
  }
  const usages = project.usagesOfScript(guid);
  const live = await project.live.findInstances(project.assetPath(scriptUri.fsPath));
  if (!usages.length && !live?.length) {
    void vscode.window.showInformationMessage(`Unity: ${path.basename(scriptUri.fsPath)} is not used in any scene, prefab or asset.`);
    return;
  }
  const connected = project.bridge.connected;
  const picks: UsagePick[] = [];
  if (live?.length) {
    picks.push({ label: 'open in Unity now', kind: vscode.QuickPickItemKind.Separator });
    for (const inst of live) {
      picks.push({
        label: `$(plug) ${inst.path}`,
        description: `${inst.scene}${inst.active ? '' : ' · inactive'}${inst.enabled ? '' : ' · disabled'}`,
        live: inst,
      });
    }
  }
  const icon = { scene: '$(globe)', prefab: '$(package)', asset: '$(file)' } as const;
  for (const kind of ['scene', 'prefab', 'asset'] as const) {
    const group = usages.filter((u) => u.assetKind === kind);
    if (!group.length) continue;
    picks.push({ label: `${kind}s`, kind: vscode.QuickPickItemKind.Separator });
    for (const u of group) {
      picks.push({
        label: `${icon[kind]} ${u.gameObjectPath ?? path.basename(u.assetFile)}`,
        description: project.assetPath(u.assetFile),
        detail: u.via.length ? `via prefab ${u.via.join(' → ')}` : undefined,
        buttons: connected ? [OPEN_YAML] : undefined,
        usage: u,
      });
    }
  }

  const qp = vscode.window.createQuickPick<UsagePick>();
  qp.items = picks;
  qp.title = `${path.basename(scriptUri.fsPath, '.cs')}: ${summarizeUsages(usages)}`;
  qp.placeholder = connected ? 'Select to show the object in Unity' : 'Select to open the asset (connect Unity to select objects there)';
  qp.matchOnDescription = true;
  qp.matchOnDetail = true;
  qp.onDidTriggerItemButton((e) => {
    qp.hide();
    if (e.item.usage) void openYaml(e.item.usage);
  });
  qp.onDidAccept(() => {
    const picked = qp.selectedItems[0];
    qp.hide();
    if (picked?.live) void selectInUnity(project, { handle: picked.live.handle });
    else if (picked?.usage && project.bridge.connected) {
      void selectInUnity(project, { assetPath: project.assetPath(picked.usage.assetFile), fileId: picked.usage.fileId });
    } else if (picked?.usage) void openYaml(picked.usage);
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

export async function showInspectorValues(project: UnityProject, field: string, entries: InspectorValue[]): Promise<void> {
  const picked = await vscode.window.showQuickPick(
    entries.map((e) => ({ label: e.value, description: e.owner, detail: e.source, entry: e })),
    { title: `${field}: Inspector values`, placeHolder: 'Select to show the object in Unity', matchOnDescription: true },
  );
  if (picked) await selectInUnity(project, { handle: picked.entry.handle });
}
