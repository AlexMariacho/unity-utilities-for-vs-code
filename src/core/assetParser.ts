/**
 * Line-based reader for Unity text-serialized YAML (scenes, prefabs, assets) and .meta files.
 * Unity's YAML is regular enough that a full YAML parser is unnecessary and much slower.
 */

export interface ScriptUsage {
  scriptGuid: string;
  /** Hierarchy path of the owning GameObject; undefined for ScriptableObject assets. */
  gameObjectPath?: string;
  /** Zero-based line of the component's document header. */
  line: number;
  fileId: string;
}

export interface PrefabInstanceUsage {
  sourcePrefabGuid: string;
  /** Instance name if overridden in the instance modifications. */
  name?: string;
  line: number;
  fileId: string;
}

export interface AssetUsages {
  scripts: ScriptUsage[];
  prefabInstances: PrefabInstanceUsage[];
}

const CLASS_GAMEOBJECT = 1;
const CLASS_TRANSFORM = 4;
const CLASS_RECTTRANSFORM = 224;
const CLASS_MONOBEHAVIOUR = 114;
const CLASS_PREFABINSTANCE = 1001;

const HEADER = /^--- !u!(\d+) &(-?\d+)( stripped)?/;
const FILE_ID = /fileID:\s*(-?\d+)/;
const GUID = /guid:\s*([0-9a-f]{32})/;

export function parseMetaGuid(text: string): string | undefined {
  return /^guid:\s*([0-9a-f]{32})/m.exec(text)?.[1];
}

export function isTextSerialized(text: string): boolean {
  return text.startsWith('%YAML');
}

interface Doc {
  classId: number;
  fileId: string;
  line: number;
  stripped: boolean;
  name?: string;
  gameObject?: string;
  father?: string;
  scriptGuid?: string;
  sourcePrefabGuid?: string;
  modifiedName?: string;
}

export function parseAssetUsages(text: string): AssetUsages {
  const lines = text.split(/\r?\n/);
  const docs: Doc[] = [];
  let doc: Doc | undefined;
  let pendingNameModification = false;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (l.startsWith('---')) {
      const h = HEADER.exec(l);
      doc = h ? { classId: Number(h[1]), fileId: h[2], line: k, stripped: !!h[3] } : undefined;
      if (doc) docs.push(doc);
      pendingNameModification = false;
      continue;
    }
    if (!doc) continue;
    switch (doc.classId) {
      case CLASS_GAMEOBJECT:
        if (l.startsWith('  m_Name: ')) doc.name = l.slice(10).trim();
        break;
      case CLASS_TRANSFORM:
      case CLASS_RECTTRANSFORM:
        if (l.startsWith('  m_GameObject: ')) doc.gameObject = FILE_ID.exec(l)?.[1];
        else if (l.startsWith('  m_Father: ')) doc.father = FILE_ID.exec(l)?.[1];
        break;
      case CLASS_MONOBEHAVIOUR:
        if (l.startsWith('  m_GameObject: ')) doc.gameObject = FILE_ID.exec(l)?.[1];
        else if (l.startsWith('  m_Script: ')) doc.scriptGuid = GUID.exec(l)?.[1];
        break;
      case CLASS_PREFABINSTANCE:
        if (l.startsWith('  m_SourcePrefab: ')) doc.sourcePrefabGuid = GUID.exec(l)?.[1];
        else if (/^\s+propertyPath: m_Name\s*$/.test(l)) pendingNameModification = true;
        else if (pendingNameModification && /^\s+value: /.test(l)) {
          doc.modifiedName ??= l.replace(/^\s+value: /, '').trim();
          pendingNameModification = false;
        } else if (/^\s+- target:/.test(l)) pendingNameModification = false;
        break;
    }
  }

  const byId = new Map(docs.map((d) => [d.fileId, d]));
  const transformOf = new Map<string, Doc>();
  for (const d of docs) {
    if ((d.classId === CLASS_TRANSFORM || d.classId === CLASS_RECTTRANSFORM) && d.gameObject) transformOf.set(d.gameObject, d);
  }
  const nameOf = (goId: string) => byId.get(goId)?.name ?? '?';
  const pathOf = (goId: string): string => {
    const parts = [nameOf(goId)];
    let t = transformOf.get(goId);
    for (let guard = 0; t?.father && t.father !== '0' && guard < 256; guard++) {
      const parent = byId.get(t.father);
      if (!parent?.gameObject) break;
      parts.unshift(nameOf(parent.gameObject));
      t = parent;
    }
    return parts.join('/');
  };

  const scripts: ScriptUsage[] = [];
  const prefabInstances: PrefabInstanceUsage[] = [];
  for (const d of docs) {
    if (d.classId === CLASS_MONOBEHAVIOUR && d.scriptGuid && !d.stripped) {
      const go = d.gameObject && d.gameObject !== '0' ? d.gameObject : undefined;
      scripts.push({ scriptGuid: d.scriptGuid, gameObjectPath: go ? pathOf(go) : undefined, line: d.line, fileId: d.fileId });
    } else if (d.classId === CLASS_PREFABINSTANCE && d.sourcePrefabGuid) {
      prefabInstances.push({ sourcePrefabGuid: d.sourcePrefabGuid, name: d.modifiedName, line: d.line, fileId: d.fileId });
    }
  }
  return { scripts, prefabInstances };
}
