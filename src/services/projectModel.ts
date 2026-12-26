import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { CsprojInfo, parseCsproj, pathKey, predefinedAssembly } from '../core/csproj';
import { IndexedType } from '../core/typeIndex';

interface Visibility {
  /** Origin keys (assemblies and source files) visible from a document; undefined means "everything". */
  origins?: Set<string>;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function listDlls(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.dll')).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/**
 * Assembly layout of a Unity project, read from the .csproj files Unity generates.
 * Falls back to the installed editor's managed assemblies when there are none.
 */
export class ProjectModel {
  csprojs: CsprojInfo[] = [];
  /** Source file key -> owning csproj. */
  private fileOwner = new Map<string, CsprojInfo>();
  private byCsprojKey = new Map<string, CsprojInfo>();
  private visibilityCache = new Map<CsprojInfo, Set<string>>();
  fallbackAssemblies: string[] = [];

  constructor(readonly root: string, private readonly editorPathSetting: string) {}

  /** Reads all project files; the previous model stays in effect until the new one is complete. */
  async load(): Promise<void> {
    const csprojs: CsprojInfo[] = [];
    const fileOwner = new Map<string, CsprojInfo>();
    const byCsprojKey = new Map<string, CsprojInfo>();
    const entries = await fs.readdir(this.root).catch(() => [] as string[]);
    for (const e of entries.filter((f) => f.toLowerCase().endsWith('.csproj'))) {
      const file = path.join(this.root, e);
      try {
        const info = parseCsproj(await fs.readFile(file, 'utf8'), file);
        csprojs.push(info);
        byCsprojKey.set(pathKey(file), info);
        for (const f of info.compileFiles) fileOwner.set(pathKey(f), info);
      } catch {
        // Unreadable project file: ignore, Unity regenerates them.
      }
    }
    this.fallbackAssemblies = csprojs.length ? [] : await this.findFallbackAssemblies();
    this.csprojs = csprojs;
    this.fileOwner = fileOwner;
    this.byCsprojKey = byCsprojKey;
    this.visibilityCache.clear();
  }

  /** Project a script compiles into according to Unity's rules, even if Unity has not regenerated it yet. */
  async resolveOwner(file: string): Promise<CsprojInfo | undefined> {
    const known = this.ownerOf(file);
    if (known) return known;
    const byAssembly = (name: string | undefined) =>
      name === undefined ? undefined : this.csprojs.find((c) => c.assemblyName.toLowerCase() === name.toLowerCase());
    for (let dir = path.dirname(file); path.relative(this.root, dir) && !path.relative(this.root, dir).startsWith('..'); dir = path.dirname(dir)) {
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      const definition = names.find((n) => /\.(asmdef|asmref)$/i.test(n));
      if (!definition) continue;
      try {
        const json = JSON.parse((await fs.readFile(path.join(dir, definition), 'utf8')).replace(/^\uFEFF/, ''));
        if (/\.asmdef$/i.test(definition)) return byAssembly(json.name);
        if (typeof json.reference === 'string' && !json.reference.startsWith('GUID:')) return byAssembly(json.reference);
      } catch {
        return undefined;
      }
      // An .asmref by GUID: any sibling script already known to Unity tells the assembly.
      for (const n of names) {
        const owner = n.toLowerCase().endsWith('.cs') ? this.ownerOf(path.join(dir, n)) : undefined;
        if (owner) return owner;
      }
      return undefined;
    }
    return byAssembly(predefinedAssembly(path.relative(this.root, file)));
  }

  /** Registers a new script with its project in memory. */
  adopt(file: string, owner: CsprojInfo): void {
    if (this.fileOwner.has(pathKey(file))) return;
    owner.compileFiles.push(file);
    this.fileOwner.set(pathKey(file), owner);
    this.visibilityCache.clear();
  }

  forget(file: string): CsprojInfo | undefined {
    const key = pathKey(file);
    const owner = this.fileOwner.get(key);
    if (!owner) return undefined;
    owner.compileFiles = owner.compileFiles.filter((f) => pathKey(f) !== key);
    this.fileOwner.delete(key);
    this.visibilityCache.clear();
    return owner;
  }

  get hasCsprojs(): boolean {
    return this.csprojs.length > 0;
  }

  /** All assemblies referenced by any project (or the fallback set). */
  allAssemblies(): string[] {
    if (!this.hasCsprojs) return this.fallbackAssemblies;
    const seen = new Map<string, string>();
    for (const c of this.csprojs) for (const r of c.references) seen.set(pathKey(r), r);
    return [...seen.values()];
  }

  /** All source files belonging to Unity assemblies (empty when there are no csprojs). */
  allSourceFiles(): string[] {
    return this.csprojs.flatMap((c) => c.compileFiles);
  }

  ownerOf(file: string): CsprojInfo | undefined {
    return this.fileOwner.get(pathKey(file));
  }

  /** Predicate telling whether a type can be used from `file`. Types of scripts Unity has not assigned yet are visible. */
  visibleFrom(file: string): (type: IndexedType) => boolean {
    const { origins } = this.visibilityFor(file);
    return (t) => !origins || origins.has(t.origin) || (t.originKind === 'source' && !this.fileOwner.has(t.origin));
  }

  private visibilityFor(file: string): Visibility {
    const owner = this.ownerOf(file);
    if (!owner) return {};
    let origins = this.visibilityCache.get(owner);
    if (!origins) {
      origins = new Set<string>();
      for (const r of owner.references) origins.add(pathKey(r));
      for (const c of [owner, ...owner.projectReferences.map((p) => this.byCsprojKey.get(pathKey(p)))]) {
        if (c) for (const f of c.compileFiles) origins.add(pathKey(f));
      }
      this.visibilityCache.set(owner, origins);
    }
    return { origins };
  }

  private async findFallbackAssemblies(): Promise<string[]> {
    const result: string[] = [];
    const editor = await this.findEditor();
    if (editor) {
      const managedRoots = [path.join(editor, 'Data', 'Managed'), path.join(editor, 'Contents', 'Managed')];
      for (const m of managedRoots) {
        result.push(...(await listDlls(path.join(m, 'UnityEngine'))));
      }
      for (const ns of [path.join(editor, 'Data', 'NetStandard', 'ref', '2.1.0'), path.join(editor, 'Contents', 'NetStandard', 'ref', '2.1.0')]) {
        result.push(...(await listDlls(ns)));
      }
    }
    result.push(...(await listDlls(path.join(this.root, 'Library', 'ScriptAssemblies'))));
    return result;
  }

  /** Locates the Unity editor folder matching ProjectSettings/ProjectVersion.txt. */
  private async findEditor(): Promise<string | undefined> {
    const candidates: string[] = [];
    if (this.editorPathSetting) candidates.push(this.editorPathSetting, path.join(this.editorPathSetting, 'Editor'));
    let version: string | undefined;
    try {
      const text = await fs.readFile(path.join(this.root, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8');
      version = /m_EditorVersion:\s*(\S+)/.exec(text)?.[1];
    } catch {
      // Not fatal.
    }
    if (version) {
      const hubRoots: string[] = [];
      const appData = process.env.APPDATA ?? path.join(os.homedir(), 'Library', 'Application Support');
      try {
        const secondary = JSON.parse(await fs.readFile(path.join(appData, 'UnityHub', 'secondaryInstallPath.json'), 'utf8'));
        if (typeof secondary === 'string' && secondary) hubRoots.push(secondary);
      } catch {
        // Hub not installed or default location used.
      }
      hubRoots.push('C:\\Program Files\\Unity\\Hub\\Editor', '/Applications/Unity/Hub/Editor', path.join(os.homedir(), 'Unity', 'Hub', 'Editor'));
      for (const h of hubRoots) {
        candidates.push(path.join(h, version, 'Editor'), path.join(h, version, 'Unity.app'));
      }
    }
    for (const c of candidates) {
      if ((await exists(path.join(c, 'Data', 'Managed'))) || (await exists(path.join(c, 'Contents', 'Managed')))) return c;
    }
    return undefined;
  }
}
