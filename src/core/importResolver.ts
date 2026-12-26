import { CSharpFileInfo, namespaceAt, scanCSharp, stripNonCode } from './csharpSource';
import { IndexedType, TypeIndex, enclosingNamespaces, fullNameOf } from './typeIndex';

/** An identifier used where only a type can appear. */
export interface TypeReference {
  name: string;
  arity: number;
  start: number;
  end: number;
  isAttribute: boolean;
  /** `Name.Member`: could also be a member inherited from a base class. */
  isStaticAccess: boolean;
}

export interface MissingImport {
  reference: TypeReference;
  /** Namespaces that would make the reference compile, best guess first. */
  namespaces: string[];
  /** Safe to add without asking: one candidate and no other plausible meaning of the name. */
  isCertain: boolean;
}

type IsVisible = (type: IndexedType) => boolean;

/** Keywords after which an identifier cannot be a type reference that needs an import. */
const NOT_BEFORE_TYPE = new Set([
  'class', 'struct', 'interface', 'enum', 'record', 'namespace', 'using', 'goto', 'void', 'var', 'bool', 'byte', 'sbyte',
  'char', 'decimal', 'double', 'float', 'int', 'uint', 'long', 'ulong', 'short', 'ushort', 'object', 'string', 'dynamic',
  'nint', 'nuint', 'from', 'let', 'into', 'break', 'continue', 'operator', 'this', 'base',
]);
/** Keywords that may directly precede a type. Any other word before an identifier is itself the type of a declaration. */
const BEFORE_TYPE = new Set([
  'public', 'private', 'protected', 'internal', 'static', 'readonly', 'const', 'volatile', 'new', 'override', 'virtual',
  'abstract', 'sealed', 'extern', 'unsafe', 'async', 'partial', 'event', 'delegate', 'ref', 'out', 'in', 'params',
  'return', 'throw', 'as', 'is', 'not', 'and', 'or', 'await', 'yield', 'case', 'else', 'do', 'when', 'implicit', 'explicit', 'required',
]);
/** Words that can follow an expression, so `Name <word>` is not a declaration. */
const NOT_DECLARATION_NAME = new Set(['is', 'as', 'in', 'and', 'or', 'not', 'when', 'with', 'where', 'select', 'orderby', 'on', 'equals', 'join', 'into', 'let', 'switch', 'group', 'by', 'ascending', 'descending']);

const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\r' || c === '\n';
const isWord = (c: string | undefined) => !!c && (/\w/.test(c) || c > '\x7f');

function skipSpace(s: string, i: number): number {
  while (i < s.length && isSpace(s[i])) i++;
  return i;
}

function skipSpaceBack(s: string, i: number): number {
  while (i >= 0 && isSpace(s[i])) i--;
  return i;
}

function wordEndingAt(s: string, i: number): string {
  let from = i;
  while (from >= 0 && isWord(s[from])) from--;
  return s.slice(from + 1, i + 1);
}

function wordStartingAt(s: string, i: number): string {
  let to = i;
  while (to < s.length && isWord(s[to])) to++;
  return s.slice(i, to);
}

/** Parses `<...>` at `i`; returns the offset after `>` and the number of arguments. */
function readTypeArguments(s: string, i: number): { end: number; arity: number } | undefined {
  let depth = 0;
  let arity = 1;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '<') depth++;
    else if (c === '>') {
      if (--depth === 0) return { end: k + 1, arity };
    } else if (c === ',') {
      if (depth === 1) arity++;
    } else if (!isWord(c) && !isSpace(c) && !'.[]?():'.includes(c)) return undefined;
  }
  return undefined;
}

/** True when `i` (a `<` or `,`) sits in a type argument list: `Dictionary<int, `. */
function insideTypeArguments(s: string, i: number): boolean {
  let depth = 0;
  for (let k = i; k >= 0; k--) {
    const c = s[k];
    if (c === '>') depth++;
    else if (c === '<') {
      if (depth === 0) return isWord(s[k - 1]);
      depth--;
    } else if (!isWord(c) && !isSpace(c) && !',.[]?'.includes(c)) return false;
  }
  return false;
}

/** Names declared as fields, properties, methods, parameters or locals anywhere in the file. */
function collectDeclaredNames(clean: string): Set<string> {
  const names = new Set<string>();
  for (const m of clean.matchAll(/([\w>\]?])\s+([A-Z_]\w*)\s*(?=[;={,)(]|in\b)/g)) {
    const at = m.index!;
    const word = isWord(m[1]) ? wordEndingAt(clean, at) : '';
    if (!BEFORE_TYPE.has(word)) names.add(m[2]);
  }
  return names;
}

/** Type parameters of generic types and methods: `class A<TRequest>`, `T Get<T>(`, `where T :`. */
function collectTypeParameters(clean: string): Set<string> {
  const names = new Set<string>();
  const declaration = /(?:\b(?:class|struct|interface|record)\s+\w+|\bdelegate\s+[\w.<>[\]?, ]+?\s\w+|[\w>\]?]\s+\w+)\s*<([\w\s,]+)>\s*(?=[({:]|where\b|$)/gm;
  for (const m of clean.matchAll(declaration)) for (const p of m[1].split(',')) names.add(p.replace(/\b(?:in|out)\s/, '').trim());
  for (const m of clean.matchAll(/\bwhere\s+(\w+)\s*:/g)) names.add(m[1]);
  return names;
}

/** Classifies the identifier at [start, end) of comment-free code. */
function typeReferenceAt(clean: string, start: number, end: number, declaredMembers: Set<string>): TypeReference | undefined {
  const name = clean.slice(start, end);
  if (!/^[A-Z_]\w*$/.test(name)) return undefined;
  const p = skipSpaceBack(clean, start - 1);
  const before = clean[p];
  const previousWord = isWord(before) ? wordEndingAt(clean, p) : '';
  if (before === '.' || before === '@' || (before === ':' && clean[p - 1] === ':')) return undefined;
  if (previousWord && (NOT_BEFORE_TYPE.has(previousWord) || !BEFORE_TYPE.has(previousWord))) return undefined;
  if (before === '?' || before === '*') return undefined;
  if (before === '>' && clean[p - 1] !== '=') return undefined; // `List<int> Name`
  if (before === ']' && /[[,]/.test(clean[skipSpaceBack(clean, p - 1)] ?? '')) return undefined; // `Foo[] Name`

  let next = skipSpace(clean, end);
  let arity = 0;
  if (clean[next] === '<') {
    const args = readTypeArguments(clean, next);
    if (!args) return undefined;
    arity = args.arity;
    next = skipSpace(clean, args.end);
  }
  const reference = (isAttribute = false, isStaticAccess = false): TypeReference => ({ name, arity, start, end, isAttribute, isStaticAccess });

  // [Attribute] and [Attribute(...)]
  if (before === '[' && arity === 0 && /[\](,]/.test(clean[next] ?? '')) {
    const q = skipSpaceBack(clean, p - 1);
    if (q < 0 || /[{};\](,]/.test(clean[q])) return reference(true);
    return undefined;
  }
  if (['new', 'as', 'is', 'not'].includes(previousWord)) {
    // `new` is also a member modifier; both forms are followed by a type.
    return reference();
  }
  if (before === '(') {
    const callee = wordEndingAt(clean, skipSpaceBack(clean, p - 1));
    if (callee === 'typeof' || callee === 'default' || callee === 'sizeof') return reference();
    if (!callee && clean[next] === ')') {
      const after = skipSpace(clean, next + 1);
      if (isWord(clean[after]) || clean[after] === '(') return reference(); // cast
    }
  }
  if ((before === '<' || before === ',') && /[>,<[?]/.test(clean[next] ?? '') && insideTypeArguments(clean, p)) return reference();
  if (before === ':' || before === ',') {
    const header = clean.slice(Math.max(0, start - 600), start);
    if (/\b(?:class|struct|interface|record)\s+\w+\s*(?:<[^<>{}]*>)?\s*(?:\([^{}]*\))?\s*:[^{};=?]*$/.test(header)) return reference();
  }

  // Declarations: `Foo name`, `Foo[] name`, `Foo? name`, `Foo<Bar> name`.
  let k = next;
  while (clean[k] === '[' || clean[k] === '?') {
    if (clean[k] === '?') k = skipSpace(clean, k + 1);
    else {
      const close = skipSpace(clean, k + 1);
      let c = close;
      while (clean[c] === ',') c = skipSpace(clean, c + 1);
      if (clean[c] !== ']') return undefined;
      k = skipSpace(clean, c + 1);
    }
  }
  if (isWord(clean[k]) && !/\d/.test(clean[k])) {
    const word = wordStartingAt(clean, k);
    return NOT_DECLARATION_NAME.has(word) ? undefined : reference();
  }

  // Static access: `GameManager.Instance`, unless the file declares a member with this name.
  if (clean[next] === '.' && clean[next + 1] !== '.') {
    return declaredMembers.has(name) ? undefined : reference(false, true);
  }
  return undefined;
}

/** Project types first, then Unity, then everything else; System types last. */
function rank(t: IndexedType): number {
  if (t.originKind === 'source') return 0;
  if (/^Unity(Engine|Editor)?(\.|$)/.test(t.namespace)) return 1;
  return /^System(\.|$)/.test(t.namespace) ? 2 : 3;
}

function namesOf(ref: Pick<TypeReference, 'name' | 'isAttribute'>): string[] {
  return ref.isAttribute ? [ref.name, `${ref.name}Attribute`] : [ref.name];
}

/**
 * Namespaces to import for a reference, or undefined when it already resolves.
 * An empty array means the type is unknown.
 */
function importsFor(
  ref: TypeReference,
  info: CSharpFileInfo,
  clean: string,
  index: TypeIndex,
  isVisible: IsVisible,
): Pick<MissingImport, 'namespaces' | 'isCertain'> | undefined {
  const names = namesOf(ref);
  if (info.types.some((t) => names.includes(t.name))) return undefined;
  if (new RegExp(`\\busing\\s+${ref.name}\\s*=`).test(clean)) return undefined;
  const enclosing = enclosingNamespaces(namespaceAt(info, ref.start));
  // `System.Action`: the identifier is the start of a qualified name.
  if (enclosing.some((ns) => index.isNamespace(fullNameOf(ns, ref.name)))) return undefined;
  const inScope = new Set([...info.usings, ...enclosing]);
  const found = names
    .flatMap((n) => index.findByName(n))
    .filter((t) => t.arity === ref.arity && (!ref.isAttribute || t.kind === 'class') && isVisible(t));
  if (found.some((t) => inScope.has(t.namespace))) return undefined;
  found.sort((a, b) => rank(a) - rank(b) || a.namespace.localeCompare(b.namespace));
  if (ref.isStaticAccess && index.hasMember(ref.name)) {
    // Probably an inherited member; still worth offering when it is also a type of this project.
    return { namespaces: [...new Set(found.filter((t) => t.originKind === 'source').map((t) => t.namespace))].filter(Boolean), isCertain: false };
  }
  const namespaces = [...new Set(found.map((t) => t.namespace))].filter(Boolean);
  const isCertain = namespaces.length === 1 && !index.hasNestedType(ref.name) && (!ref.isStaticAccess || found[0].originKind === 'source');
  return { namespaces, isCertain };
}

/** Finds type references in [from, to) that do not resolve but exist in some other namespace. */
export function findMissingImports(text: string, index: TypeIndex, isVisible: IsVisible, from = 0, to = text.length): MissingImport[] {
  const clean = stripNonCode(text);
  const info = scanCSharp(text);
  const enums = info.types.filter((t) => t.kind === 'enum' && t.bodyStart >= 0);
  const declared = collectDeclaredNames(clean);
  const typeParameters = collectTypeParameters(clean);
  const result: MissingImport[] = [];
  const identifier = /(?<![\w@])[A-Z_]\w*/g;
  identifier.lastIndex = from;
  for (let m = identifier.exec(clean); m && m.index < to; m = identifier.exec(clean)) {
    const start = m.index;
    if (!index.findByName(m[0]).length && !index.findByName(`${m[0]}Attribute`).length) continue;
    if (typeParameters.has(m[0]) || enums.some((e) => e.bodyStart < start && start < e.bodyEnd)) continue;
    const reference = typeReferenceAt(clean, start, start + m[0].length, declared);
    if (!reference) continue;
    const imports = importsFor(reference, info, clean, index, isVisible);
    if (imports?.namespaces.length) result.push({ reference, ...imports });
  }
  return result;
}
