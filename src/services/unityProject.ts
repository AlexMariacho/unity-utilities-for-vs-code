import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { AssetUsages, PrefabInstanceUsage, ScriptUsage, isTextSerialized, parseAssetUsages, parseMetaGuid } from '../core/assetParser';
import { CsprojInfo, pathKey, updateCompileItems } from '../core/csproj';
import { scanCSharp } from '../core/csharpSource';
import { readAssemblyTypes } from '../core/metadataReader';
import { TypeIndex } from '../core/typeIndex';
import { pool, walkFiles } from './fileWalk';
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
  private syncTimer?: NodeJS.Timeout;
  private watching = false;
  private indexing?: Promise<void>;
  /** Modification time of indexed assemblies, to skip unchanged ones when project files are regenerated. */
  private readonly assemblyTimes = new Map<string, number>();
  /** Indexed scripts: path key -> path. */
  private readonly sourceFiles = new Map<string, string>();
  private readonly pendingSync = new Map<CsprojInfo, { added: Set<string>; removed: Set<string> }>();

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
    await this.index();
  }

  private async index(): Promise<void> {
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
    this.assemblyTimes.clear();
    await this.index();
  }

  // ---- Types -------------------------------------------------------------

  /** Brings the type index up to date. Existing entries stay usable meanwhile. */
  async indexTypes(): Promise<void> {
    // Runs strictly one after another: a later run must see the latest project files.
    const run = (this.indexing ?? Promise.resolve()).then(() => this.updateTypes());
    this.indexing = run.catch(() => undefined);
    return run;
  }

  private async updateTypes(): Promise<void> {
    const started = Date.now();
    await this.model.load();
    const assemblies = this.model.allAssemblies();
    let failed = 0;
    let read = 0;
    await pool(assemblies, 16, async (dll) => {
      const key = pathKey(dll);
      try {
        const { mtimeMs } = await fs.stat(dll);
        if (this.types.hasAssembly(key) && this.assemblyTimes.get(key) === mtimeMs) return;
        this.types.setAssembly(key, path.basename(dll, path.extname(dll)), readAssemblyTypes(await fs.readFile(dll)));
        this.assemblyTimes.set(key, mtimeMs);
        read++;
      } catch {
        failed++;
      }
    });
    // Scripts on disk that Unity has not added to a project yet belong to the index as well.
    const isScript = (name: string) => name.toLowerCase().endsWith('.cs');
    const onDisk = (await Promise.all(['Assets', 'Packages'].map((d) => walkFiles(path.join(this.root, d), isScript)))).flat();
    if (this.model.hasCsprojs) {
      for (const file of onDisk) {
        if (this.model.ownerOf(file)) continue;
        const owner = await this.model.resolveOwner(file);
        if (owner) this.model.adopt(file, owner);
      }
    }
    const sources = new Map([...this.model.allSourceFiles(), ...onDisk].map((f) => [pathKey(f), f]));
    await pool([...sources.values()], 32, (file) => this.indexSourceFile(file));
    this.types.retain(new Set(assemblies.map(pathKey)), new Set(sources.keys()));
    for (const key of [...this.sourceFiles.keys()]) if (!sources.has(key)) this.sourceFiles.delete(key);
    this.typesReady = true;
    this.log.appendLine(
      `[types] ${this.model.csprojs.length} csproj, ${assemblies.length - failed}/${assemblies.length} assemblies (${read} read), ` +
        `${sources.size} sources, ${this.types.size} types in ${Date.now() - started} ms`,
    );
    this.fireChange();
  }

  private async indexSourceFile(file: string): Promise<void> {
    try {
      this.indexSourceText(file, await fs.readFile(file, 'utf8'));
    } catch {
      this.removeSource(file);
    }
  }

  /** All scripts of the project, including ones Unity has not picked up yet. */
  scripts(): string[] {
    return [...this.sourceFiles.values()];
  }

  /** Indexes text that may not be saved yet. */
  indexSourceText(file: string, text: string): void {
    this.sourceFiles.set(pathKey(file), file);
    this.types.setSourceFile(pathKey(file), path.basename(file), scanCSharp(text));
  }

  private removeSource(file: string): void {
    this.sourceFiles.delete(pathKey(file));
    this.types.removeSourceFile(pathKey(file));
  }

  // ---- Assets ------------------------------------------------------------

  async indexAssets(): Promise<void> {
    const started = Date.now();
    const list = (extensions: RegExp) =>
      Promise.all(['Assets', 'Packages'].map((d) => walkFiles(path.join(this.root, d), (n) => extensions.test(n)))).then((l) => l.flat());
    const metas = await list(/\.(cs|prefab)\.meta$/i);
    await pool(metas, 32, (file) => this.indexMeta(file));
    const assetFiles = await list(/\.(unity|prefab|asset)$/i);
    await pool(assetFiles, 8, (file) => this.indexAsset(file));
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
    if (this.watching) return;
    this.watching = true;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.root, '**/*.{cs,csproj,meta,unity,prefab,asset}'));
    const onEvent = (uri: vscode.Uri, deleted: boolean) => void this.onFileEvent(uri.fsPath, deleted);
    watcher.onDidCreate((u) => onEvent(u, false));
    watcher.onDidChange((u) => onEvent(u, false));
    watcher.onDidDelete((u) => onEvent(u, true));
    this.disposables.push(watcher);
  }

  /** Assigns a new script to its assembly, or removes a deleted one, without waiting for Unity. */
  private async updateMembership(file: string, deleted: boolean): Promise<void> {
    if (!this.model.hasCsprojs) return;
    const known = this.model.ownerOf(file);
    if (deleted ? !known : known) return;
    const owner = deleted ? this.model.forget(file) : await this.model.resolveOwner(file);
    if (!owner) return;
    if (!deleted) this.model.adopt(file, owner);
    if (!vscode.workspace.getConfiguration('unityForVSCode').get<boolean>('projectSync.enabled', true)) return;
    const pending = this.pendingSync.get(owner) ?? { added: new Set<string>(), removed: new Set<string>() };
    this.pendingSync.set(owner, pending);
    (deleted ? pending.removed : pending.added).add(file);
    (deleted ? pending.added : pending.removed).delete(file);
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.syncProjectFiles(), 500);
  }

  private async syncProjectFiles(): Promise<void> {
    const pending = [...this.pendingSync];
    this.pendingSync.clear();
    for (const [project, { added, removed }] of pending) {
      try {
        const text = await fs.readFile(project.file, 'utf8');
        const updated = updateCompileItems(text, project.file, [...added], [...removed]);
        if (updated === undefined) continue;
        await fs.writeFile(project.file, updated, 'utf8');
        this.log.appendLine(`[project] ${path.basename(project.file)}: +${added.size} -${removed.size} scripts`);
      } catch (err) {
        this.log.appendLine(`[project] ${path.basename(project.file)}: ${err instanceof Error ? err.message : err}`);
      }
    }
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
      if (deleted) this.removeSource(file);
      else await this.indexSourceFile(file);
      await this.updateMembership(file, deleted);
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
    clearTimeout(this.syncTimer);
    for (const d of this.disposables) d.dispose();
  }
}
