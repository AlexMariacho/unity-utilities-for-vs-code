import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { AssetUsages, PrefabInstanceUsage, ScriptUsage, isTextSerialized, parseAssetUsages, parseMetaGuid } from '../core/assetParser';
import { pathKey } from '../core/csproj';
import { scanCSharp } from '../core/csharpSource';
import { readAssemblyTypes } from '../core/metadataReader';
import { TypeIndex } from '../core/typeIndex';
import { LiveData } from './liveData';
import { ProjectModel } from './projectModel';
import { UnityBridge } from './unityBridge';

export type AssetKind = 'scene' | 'prefab' | 'asset';

export interface AssetUsageItem {
  assetFile: string;
  assetKind: AssetKind;
  line: number;
  /** YAML fileID of the component (direct usage) or of the PrefabInstance (usage via prefab). */
  fileId: string;
  gameObjectPath?: string;
  /** Prefab chain through which the script reaches this asset, outermost last. */
  via: string[];
}

interface IndexedAsset {
  file: string;
  kind: AssetKind;
  usages: AssetUsages;
}

const MAX_ASSET_SIZE = 64 * 1024 * 1024;
const IGNORED_DIRS = /[\\/](Library|Temp|Logs|obj|UserSettings)[\\/]/i;

async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function assetKindOf(file: string): AssetKind | undefined {
  const ext = path.extname(file).toLowerCase();
  return ext === '.unity' ? 'scene' : ext === '.prefab' ? 'prefab' : ext === '.asset' ? 'asset' : undefined;
}

/** One Unity project (workspace folder containing ProjectSettings/ProjectVersion.txt). */
export class UnityProject implements vscode.Disposable {
  readonly model: ProjectModel;
  readonly types = new TypeIndex();
  typesReady = false;
  assetsReady = false;

  /** Script or prefab GUID -> file path, and the reverse. */
  private readonly guidToFile = new Map<string, string>();
  private readonly fileToGuid = new Map<string, string>();
  private readonly assets = new Map<string, IndexedAsset>();
  private reverse?: {
    scripts: Map<string, { asset: IndexedAsset; usage: ScriptUsage }[]>;
    prefabInstances: Map<string, { asset: IndexedAsset; usage: PrefabInstanceUsage }[]>;
  };

  readonly bridge: UnityBridge;
  readonly live: LiveData;

  private readonly changeEmitter = new vscode.EventEmitter<void>();
  /** Fires when indexes change (debounced). */
  readonly onDidChange = this.changeEmitter.event;
  private readonly disposables: vscode.Disposable[] = [this.changeEmitter];
  private changeTimer?: NodeJS.Timeout;
  private csprojTimer?: NodeJS.Timeout;

  constructor(readonly root: string, private readonly log: vscode.OutputChannel) {
    const config = vscode.workspace.getConfiguration('unityForVSCode');
    this.model = new ProjectModel(root, config.get<string>('editorPath', ''));
    this.bridge = new UnityBridge(root, log);
    this.live = new LiveData(this.bridge);
    this.disposables.push(this.live, this.bridge);
  }

  /** Project-relative path with forward slashes, as Unity's AssetDatabase expects. */
  assetPath(file: string): string {
    return path.relative(this.root, file).split(path.sep).join('/');
  }

  contains(file: string): boolean {
    const rel = path.relative(this.root, file);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  async start(): Promise<void> {
    this.watch();
    if (vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('bridge.enabled', true)) this.bridge.start();
    await this.indexTypes();
    if (vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('assetUsages.enabled', true)) {
      await this.indexAssets();
    }
  }

  async reindex(): Promise<void> {
    this.typesReady = false;
    this.assetsReady = false;
    this.guidToFile.clear();
    this.fileToGuid.clear();
    this.assets.clear();
    this.reverse = undefined;
    await this.start();
  }

  // ---- Types -------------------------------------------------------------

  async indexTypes(): Promise<void> {
    const started = Date.now();
    await this.model.load();
    this.types.clear();
    const assemblies = this.model.allAssemblies();
    let failed = 0;
    await pool(assemblies, 16, async (dll) => {
      try {
        this.types.setAssembly(pathKey(dll), path.basename(dll, path.extname(dll)), readAssemblyTypes(await fs.readFile(dll)));
      } catch {
        failed++;
      }
    });
    let sources = this.model.allSourceFiles();
    if (!this.model.hasCsprojs) {
      const found = await vscode.workspace.findFiles(new vscode.RelativePattern(this.root, '{Assets,Packages}/**/*.cs'));
      sources = found.map((u) => u.fsPath);
    }
    await pool(sources, 32, (file) => this.indexSourceFile(file));
    this.typesReady = true;
    this.log.appendLine(
      `[types] ${this.model.csprojs.length} csproj, ${assemblies.length - failed}/${assemblies.length} assemblies, ` +
        `${sources.length} sources, ${this.types.size} types in ${Date.now() - started} ms`,
    );
    this.fireChange();
  }

  private async indexSourceFile(file: string): Promise<void> {
    try {
      this.types.setSourceFile(pathKey(file), path.basename(file), scanCSharp(await fs.readFile(file, 'utf8')));
    } catch {
      this.types.removeSourceFile(pathKey(file));
    }
  }

  // ---- Assets ------------------------------------------------------------

  async indexAssets(): Promise<void> {
    const started = Date.now();
    const included = (u: vscode.Uri) => !IGNORED_DIRS.test(path.sep + path.relative(this.root, u.fsPath));
    const exclude = '**/{Library,Temp,Logs,obj,UserSettings}/**';
    // Asset indexing must not depend on files.exclude (Unity projects commonly hide these files).
    const metas = (await vscode.workspace.findFiles(new vscode.RelativePattern(this.root, '{Assets,Packages}/**/*.{cs,prefab}.meta'), exclude)).filter(included);
    await pool(metas, 32, (u) => this.indexMeta(u.fsPath));
    const assetFiles = (await vscode.workspace.findFiles(new vscode.RelativePattern(this.root, '{Assets,Packages}/**/*.{unity,prefab,asset}'), exclude)).filter(included);
    await pool(assetFiles, 8, (u) => this.indexAsset(u.fsPath));
    this.assetsReady = true;
    this.log.appendLine(`[assets] ${metas.length} meta, ${assetFiles.length} assets in ${Date.now() - started} ms`);
    this.fireChange();
  }

  private async indexMeta(metaFile: string): Promise<void> {
    const target = metaFile.slice(0, -'.meta'.length);
    const oldGuid = this.fileToGuid.get(pathKey(target));
    if (oldGuid) this.guidToFile.delete(oldGuid);
    this.fileToGuid.delete(pathKey(target));
    try {
      const guid = parseMetaGuid(await fs.readFile(metaFile, 'utf8'));
      if (guid) {
        this.guidToFile.set(guid, target);
        this.fileToGuid.set(pathKey(target), guid);
      }
    } catch {
      // Deleted meanwhile.
    }
  }

  private async indexAsset(file: string): Promise<void> {
    const kind = assetKindOf(file);
    const key = pathKey(file);
    this.reverse = undefined;
    try {
      if (!kind) return;
      const stat = await fs.stat(file);
      if (stat.size > MAX_ASSET_SIZE) return;
      const text = await fs.readFile(file, 'utf8');
      if (!isTextSerialized(text)) {
        this.assets.delete(key);
        return;
      }
      this.assets.set(key, { file, kind, usages: parseAssetUsages(text) });
    } catch {
      this.assets.delete(key);
    }
  }

  guidOf(file: string): string | undefined {
    return this.fileToGuid.get(pathKey(file));
  }

  /** Direct usages of a script plus usages through prefab instances (nested prefabs, variants, scenes). */
  usagesOfScript(scriptGuid: string): AssetUsageItem[] {
    const reverse = this.buildReverse();
    const result: AssetUsageItem[] = [];
    let frontier: { prefabGuid: string; via: string[] }[] = [];
    const seenPrefabs = new Set<string>();
    for (const u of reverse.scripts.get(scriptGuid) ?? []) {
      result.push({
        assetFile: u.asset.file,
        assetKind: u.asset.kind,
        line: u.usage.line,
        fileId: u.usage.fileId,
        gameObjectPath: u.usage.gameObjectPath,
        via: [],
      });
      if (u.asset.kind === 'prefab') {
        const g = this.guidOf(u.asset.file);
        if (g && !seenPrefabs.has(g)) {
          seenPrefabs.add(g);
          frontier.push({ prefabGuid: g, via: [path.basename(u.asset.file)] });
        }
      }
    }
    for (let depth = 0; depth < 8 && frontier.length; depth++) {
      const next: typeof frontier = [];
      for (const { prefabGuid, via } of frontier) {
        for (const inst of reverse.prefabInstances.get(prefabGuid) ?? []) {
          result.push({
            assetFile: inst.asset.file,
            assetKind: inst.asset.kind,
            line: inst.usage.line,
            fileId: inst.usage.fileId,
            gameObjectPath: inst.usage.name,
            via,
          });
          if (inst.asset.kind === 'prefab') {
            const g = this.guidOf(inst.asset.file);
            if (g && !seenPrefabs.has(g)) {
              seenPrefabs.add(g);
              next.push({ prefabGuid: g, via: [...via, path.basename(inst.asset.file)] });
            }
          }
        }
      }
      frontier = next;
    }
    return result;
  }

  private buildReverse() {
    if (!this.reverse) {
      const scripts = new Map<string, { asset: IndexedAsset; usage: ScriptUsage }[]>();
      const prefabInstances = new Map<string, { asset: IndexedAsset; usage: PrefabInstanceUsage }[]>();
      for (const asset of this.assets.values()) {
        for (const s of asset.usages.scripts) {
          const list = scripts.get(s.scriptGuid) ?? [];
          list.push({ asset, usage: s });
          scripts.set(s.scriptGuid, list);
        }
        for (const p of asset.usages.prefabInstances) {
          const list = prefabInstances.get(p.sourcePrefabGuid) ?? [];
          list.push({ asset, usage: p });
          prefabInstances.set(p.sourcePrefabGuid, list);
        }
      }
      this.reverse = { scripts, prefabInstances };
    }
    return this.reverse;
  }

  // ---- Watching ----------------------------------------------------------

  private watch(): void {
    if (this.disposables.length > 1) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.root, '**/*.{cs,csproj,meta,unity,prefab,asset}'));
    const onEvent = (uri: vscode.Uri, deleted: boolean) => void this.onFileEvent(uri.fsPath, deleted);
    watcher.onDidCreate((u) => onEvent(u, false));
    watcher.onDidChange((u) => onEvent(u, false));
    watcher.onDidDelete((u) => onEvent(u, true));
    this.disposables.push(watcher);
  }

  private async onFileEvent(file: string, deleted: boolean): Promise<void> {
    const ext = path.extname(file).toLowerCase();
    if (ext === '.csproj') {
      if (path.dirname(file) !== this.root) return;
      clearTimeout(this.csprojTimer);
      // Unity rewrites all project files at once; reindex when it settles.
      this.csprojTimer = setTimeout(() => void this.indexTypes(), 1500);
      return;
    }
    if (IGNORED_DIRS.test(path.sep + path.relative(this.root, file))) return;
    if (ext === '.cs') {
      if (deleted) this.types.removeSourceFile(pathKey(file));
      else await this.indexSourceFile(file);
    } else if (ext === '.meta') {
      if (!/\.(cs|prefab)\.meta$/i.test(file)) return;
      await this.indexMeta(file);
    } else if (assetKindOf(file)) {
      if (deleted) {
        this.assets.delete(pathKey(file));
        this.reverse = undefined;
      } else {
        await this.indexAsset(file);
      }
    } else {
      return;
    }
    this.fireChange();
  }

  private fireChange(): void {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.changeEmitter.fire(), 300);
  }

  dispose(): void {
    clearTimeout(this.changeTimer);
    clearTimeout(this.csprojTimer);
    for (const d of this.disposables) d.dispose();
  }
}
