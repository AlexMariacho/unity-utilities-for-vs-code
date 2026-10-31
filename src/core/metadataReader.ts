/**
 * Minimal ECMA-335 metadata reader: lists public top-level types of a .NET assembly
 * (namespace, name, generic arity, kind, base type) without loading a .NET runtime.
 * Spec: ECMA-335 partition II, chapters 24 (metadata physical layout) and 25 (PE file format).
 */

export type AssemblyTypeKind = 'class' | 'struct' | 'interface' | 'enum' | 'delegate';

export interface AssemblyType {
  namespace: string;
  name: string;
  arity: number;
  kind: AssemblyTypeKind;
  /** Full name of the base type without arity suffix, e.g. `UnityEngine.Behaviour`. */
  baseType?: string;
  isAbstract: boolean;
  isStatic: boolean;
}

const TABLE_MODULE = 0x00;
const TABLE_TYPEREF = 0x01;
const TABLE_TYPEDEF = 0x02;
const TABLE_FIELD = 0x04;
const TABLE_METHODDEF = 0x06;
const TABLE_MODULEREF = 0x1a;
const TABLE_TYPESPEC = 0x1b;
const TABLE_ASSEMBLYREF = 0x23;

const TYPE_ATTR_VISIBILITY_MASK = 0x7;
const TYPE_ATTR_PUBLIC = 0x1;
const TYPE_ATTR_INTERFACE = 0x20;
const TYPE_ATTR_ABSTRACT = 0x80;
const TYPE_ATTR_SEALED = 0x100;

export class MetadataFormatError extends Error {}

export function readAssemblyTypes(buf: Buffer): AssemblyType[] {
  const fail = (msg: string): never => {
    throw new MetadataFormatError(msg);
  };
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) fail('Not a PE file');
  const peOffset = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(peOffset) !== 0x00004550) fail('Missing PE signature');
  const coff = peOffset + 4;
  const numberOfSections = buf.readUInt16LE(coff + 2);
  const sizeOfOptionalHeader = buf.readUInt16LE(coff + 16);
  const optional = coff + 20;
  const magic = buf.readUInt16LE(optional);
  const dataDirectories = optional + (magic === 0x20b ? 112 : 96);
  const cliHeaderRva = buf.readUInt32LE(dataDirectories + 14 * 8);
  if (!cliHeaderRva) fail('Not a .NET assembly');

  const sectionsStart = optional + sizeOfOptionalHeader;
  const rvaToOffset = (rva: number): number => {
    for (let s = 0; s < numberOfSections; s++) {
      const h = sectionsStart + s * 40;
      const virtualSize = buf.readUInt32LE(h + 8);
      const virtualAddress = buf.readUInt32LE(h + 12);
      const rawSize = buf.readUInt32LE(h + 16);
      const rawPointer = buf.readUInt32LE(h + 20);
      if (rva >= virtualAddress && rva < virtualAddress + Math.max(virtualSize, rawSize)) {
        return rva - virtualAddress + rawPointer;
      }
    }
    return fail(`RVA 0x${rva.toString(16)} is outside of sections`);
  };

  const cli = rvaToOffset(cliHeaderRva);
  const metadataRoot = rvaToOffset(buf.readUInt32LE(cli + 8));
  if (buf.readUInt32LE(metadataRoot) !== 0x424a5342) fail('Bad metadata signature');
  const versionLength = buf.readUInt32LE(metadataRoot + 12);
  let p = metadataRoot + 16 + versionLength;
  const streamCount = buf.readUInt16LE(p + 2);
  p += 4;
  let tablesOffset = -1;
  let stringsOffset = -1;
  for (let s = 0; s < streamCount; s++) {
    const offset = buf.readUInt32LE(p);
    p += 8;
    let end = p;
    while (buf[end] !== 0) end++;
    const name = buf.toString('ascii', p, end);
    p = (end + 1 + 3) & ~3;
    if (name === '#~' || name === '#-') tablesOffset = metadataRoot + offset;
    else if (name === '#Strings') stringsOffset = metadataRoot + offset;
  }
  if (tablesOffset < 0 || stringsOffset < 0) fail('Missing metadata streams');

  const heapSizes = buf[tablesOffset + 6];
  const validLow = buf.readUInt32LE(tablesOffset + 8);
  const validHigh = buf.readUInt32LE(tablesOffset + 12);
  const rows = new Array<number>(64).fill(0);
  let q = tablesOffset + 24;
  for (let tbl = 0; tbl < 64; tbl++) {
    const present = tbl < 32 ? (validLow >>> tbl) & 1 : (validHigh >>> (tbl - 32)) & 1;
    if (present) {
      rows[tbl] = buf.readUInt32LE(q);
      q += 4;
    }
  }
  // Uncompressed '#-' streams with the "extra data" flag carry 4 more bytes.
  if (heapSizes & 0x40) q += 4;

  const stringIdx = heapSizes & 0x01 ? 4 : 2;
  const guidIdx = heapSizes & 0x02 ? 4 : 2;
  const simpleIdx = (tbl: number) => (rows[tbl] < 0x10000 ? 2 : 4);
  const codedIdx = (tagBits: number, tables: number[]) =>
    Math.max(...tables.map((tbl) => rows[tbl])) < 1 << (16 - tagBits) ? 2 : 4;

  const resolutionScopeIdx = codedIdx(2, [TABLE_MODULE, TABLE_MODULEREF, TABLE_ASSEMBLYREF, TABLE_TYPEREF]);
  const typeDefOrRefIdx = codedIdx(2, [TABLE_TYPEDEF, TABLE_TYPEREF, TABLE_TYPESPEC]);

  const moduleRowSize = 2 + stringIdx + guidIdx * 3;
  const typeRefRowSize = resolutionScopeIdx + stringIdx * 2;
  const typeDefRowSize = 4 + stringIdx * 2 + typeDefOrRefIdx + simpleIdx(TABLE_FIELD) + simpleIdx(TABLE_METHODDEF);

  const typeRefStart = q + rows[TABLE_MODULE] * moduleRowSize;
  const typeDefStart = typeRefStart + rows[TABLE_TYPEREF] * typeRefRowSize;

  const readIdx = (offset: number, size: number) => (size === 2 ? buf.readUInt16LE(offset) : buf.readUInt32LE(offset));
  const readString = (idx: number) => {
    const start = stringsOffset + idx;
    let end = start;
    while (buf[end] !== 0) end++;
    return buf.toString('utf8', start, end);
  };

  const typeRefName = (row: number) => {
    const o = typeRefStart + (row - 1) * typeRefRowSize + resolutionScopeIdx;
    return { name: readString(readIdx(o, stringIdx)), ns: readString(readIdx(o + stringIdx, stringIdx)) };
  };
  const typeDefName = (row: number) => {
    const o = typeDefStart + (row - 1) * typeDefRowSize + 4;
    return { name: readString(readIdx(o, stringIdx)), ns: readString(readIdx(o + stringIdx, stringIdx)) };
  };
  const fullName = (n: { name: string; ns: string }) => {
    const name = n.name.replace(/`\d+$/, '');
    return n.ns ? `${n.ns}.${name}` : name;
  };

  const result: AssemblyType[] = [];
  for (let r = 1; r <= rows[TABLE_TYPEDEF]; r++) {
    const o = typeDefStart + (r - 1) * typeDefRowSize;
    const flags = buf.readUInt32LE(o);
    if ((flags & TYPE_ATTR_VISIBILITY_MASK) !== TYPE_ATTR_PUBLIC) continue;
    const rawName = readString(readIdx(o + 4, stringIdx));
    if (rawName.includes('<')) continue;
    const namespace = readString(readIdx(o + 4 + stringIdx, stringIdx));
    const extends_ = readIdx(o + 4 + stringIdx * 2, typeDefOrRefIdx);
    let baseType: string | undefined;
    const tag = extends_ & 0x3;
    const baseRow = extends_ >>> 2;
    if (baseRow) {
      if (tag === 0) baseType = fullName(typeDefName(baseRow));
      else if (tag === 1) baseType = fullName(typeRefName(baseRow));
    }
    const arityMatch = /`(\d+)$/.exec(rawName);
    let kind: AssemblyTypeKind = 'class';
    if (flags & TYPE_ATTR_INTERFACE) kind = 'interface';
    else if (baseType === 'System.Enum') kind = 'enum';
    else if (baseType === 'System.ValueType') kind = 'struct';
    else if (baseType === 'System.MulticastDelegate') kind = 'delegate';
    result.push({
      namespace,
      name: arityMatch ? rawName.slice(0, arityMatch.index) : rawName,
      arity: arityMatch ? Number(arityMatch[1]) : 0,
      kind,
      baseType,
      isAbstract: (flags & TYPE_ATTR_ABSTRACT) !== 0 && kind === 'class',
      isStatic: (flags & TYPE_ATTR_ABSTRACT) !== 0 && (flags & TYPE_ATTR_SEALED) !== 0,
    });
  }
  return result;
}
