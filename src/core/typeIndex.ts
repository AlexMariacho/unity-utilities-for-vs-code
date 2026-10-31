import { AssemblyType } from './metadataReader';
import { CSharpFileInfo, TypeKind } from './csharpSource';
import { UNITY_MESSAGES } from './unityMessages';

export type IndexedTypeKind = TypeKind | 'delegate';

export interface IndexedType {
  name: string;
  arity: number;
  namespace: string;
  fullName: string;
  kind: IndexedTypeKind;
  /** Normalized key of the assembly or source file the type comes from. */
  origin: string;
  /** Human-readable origin: assembly name or file name. */
  originLabel: string;
  originKind: 'assembly' | 'source';
  /** Assembly types: resolved base full name. Source types: raw first base list entry. */
  baseType?: string;
  /** Source types only: context needed to resolve `baseType`. */
  usings?: string[];
}

export function fullNameOf(ns: string, name: string): string {
  return ns ? `${ns}.${name}` : name;
}

/** Namespace chain for lookup from inside `ns`: `A.B.C` -> [`A.B.C`, `A.B`, `A`, ``]. */
export function enclosingNamespaces(ns: string): string[] {
  const result: string[] = [];
  const parts = ns ? ns.split('.') : [];
  for (let k = parts.length; k > 0; k--) result.push(parts.slice(0, k).join('.'));
  result.push('');
  return result;
}

export class TypeIndex {
  private readonly assemblies = new Map<string, IndexedType[]>();
  private readonly sources = new Map<string, IndexedType[]>();
  private byFullName?: Map<string, IndexedType[]>;
  private flat?: IndexedType[];

  setAssembly(key: string, label: string, types: AssemblyType[]): void {
    this.assemblies.set(
      key,
      types.map((t) => ({
        name: t.name,
        arity: t.arity,
        namespace: t.namespace,
        fullName: fullNameOf(t.namespace, t.name),
        kind: t.kind,
        origin: key,
        originLabel: label,
        originKind: 'assembly',
        baseType: t.baseType,
      })),
    );
    this.invalidate();
  }

  hasAssembly(key: string): boolean {
    return this.assemblies.has(key);
  }

  removeAssembly(key: string): void {
    if (this.assemblies.delete(key)) this.invalidate();
  }

  setSourceFile(key: string, label: string, info: CSharpFileInfo): void {
    const types: IndexedType[] = info.types
      .filter((t) => !t.parent)
      .map((t) => ({
        name: t.name,
        arity: t.arity,
        namespace: t.namespace,
        fullName: fullNameOf(t.namespace, t.name),
        kind: t.kind,
        origin: key,
        originLabel: label,
        originKind: 'source',
        baseType: t.baseTypes[0],
        usings: info.usings,
      }));
    this.sources.set(key, types);
    this.invalidate();
  }

  removeSourceFile(key: string): void {
    if (this.sources.delete(key)) this.invalidate();
  }

  clear(): void {
    this.assemblies.clear();
    this.sources.clear();
    this.invalidate();
  }

  get size(): number {
    return this.all().length;
  }

  all(): IndexedType[] {
    if (!this.flat) {
      this.flat = [];
      for (const list of this.sources.values()) this.flat.push(...list);
      for (const list of this.assemblies.values()) this.flat.push(...list);
    }
    return this.flat;
  }

  findByFullName(fullName: string): IndexedType[] {
    if (!this.byFullName) {
      this.byFullName = new Map();
      for (const t of this.all()) {
        const list = this.byFullName.get(t.fullName);
        if (list) list.push(t);
        else this.byFullName.set(t.fullName, [t]);
      }
    }
    return this.byFullName.get(fullName) ?? [];
  }

  /** Resolves a type reference as written in code, using C# lookup rules (simplified). */
  resolve(ref: string, usings: string[], namespace: string): IndexedType | undefined {
    const pick = (list: IndexedType[]) => list.find((t) => t.kind === 'class') ?? list[0];
    const candidates: string[] = [];
    for (const ns of enclosingNamespaces(namespace)) candidates.push(fullNameOf(ns, ref));
    if (!ref.includes('.')) for (const u of usings) candidates.push(fullNameOf(u, ref));
    for (const c of candidates) {
      const found = this.findByFullName(c);
      if (found.length) return pick(found);
    }
    return undefined;
  }

  /** Full names of all base classes of a type, nearest first. */
  baseChain(type: IndexedType): string[] {
    const chain: string[] = [];
    let current: IndexedType | undefined = type;
    const seen = new Set<string>();
    while (current?.baseType && chain.length < 32) {
      const next: IndexedType | undefined =
        current.originKind === 'assembly'
          ? this.findByFullName(current.baseType)[0]
          : this.resolve(current.baseType, current.usings ?? [], current.namespace);
      const nextName = next?.fullName ?? (current.originKind === 'assembly' ? current.baseType : undefined);
      if (!nextName || seen.has(nextName)) break;
      seen.add(nextName);
      chain.push(nextName);
      current = next;
    }
    return chain;
  }

  /** Unity base classes (keys of UNITY_MESSAGES) that a class with the given base reference derives from. */
  unityBasesOf(baseRef: string, usings: string[], namespace: string): string[] {
    const direct = this.resolve(baseRef, usings, namespace);
    const chain = direct ? [direct.fullName, ...this.baseChain(direct)] : [];
    if (!direct) {
      // Index not ready or reference unresolved: fall back to well-known simple names.
      const simple = baseRef.split('.').pop()!;
      const known = Object.keys(UNITY_MESSAGES).find((k) => k.endsWith(`.${simple}`));
      if (known) chain.push(known);
    }
    return chain.filter((n) => n in UNITY_MESSAGES);
  }

  private invalidate(): void {
    this.byFullName = undefined;
    this.flat = undefined;
  }
}
