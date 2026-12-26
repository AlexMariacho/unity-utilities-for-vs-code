/**
 * Lightweight C# source scanner. It is not a parser: it strips comments and literals,
 * tracks braces and recognizes namespace/type declarations, which is all the Unity
 * features need (type index, enclosing class at the caret, declared methods, usings).
 */

export type TypeKind = 'class' | 'struct' | 'interface' | 'enum' | 'record';

export interface TypeDecl {
  name: string;
  arity: number;
  kind: TypeKind;
  namespace: string;
  /** Base list entries with generic arguments and `global::` stripped, e.g. `UnityEngine.MonoBehaviour`. */
  baseTypes: string[];
  nameOffset: number;
  /** Offset of `{`, or -1 for body-less declarations. */
  bodyStart: number;
  /** Offset of the matching `}` (text length if unclosed). */
  bodyEnd: number;
  parent?: TypeDecl;
  /** Names of methods declared directly in the type body. */
  methods: Set<string>;
  /** Methods, constructors, properties and fields declared directly in the type body. */
  members: MemberDecl[];
}

export interface MemberDecl {
  name: string;
  kind: 'method' | 'property' | 'field';
  nameOffset: number;
}

export interface CSharpFileInfo {
  usings: string[];
  /** Namespace of a file-scoped `namespace X;` declaration, or empty. */
  fileNamespace: string;
  types: TypeDecl[];
  scopes: Scope[];
}

interface Scope {
  kind: 'namespace' | 'type' | 'block';
  name?: string;
  type?: TypeDecl;
  start: number;
  end: number;
}

interface Token {
  kind: 'id' | 'punct';
  value: string;
  pos: number;
}

const TYPE_KEYWORDS = new Set(['class', 'struct', 'interface', 'enum', 'record']);
const KEYWORDS = new Set([
  'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class', 'const',
  'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern',
  'false', 'finally', 'fixed', 'float', 'for', 'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface',
  'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override',
  'params', 'private', 'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short',
  'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'virtual', 'void', 'volatile', 'while', 'where',
  'record', 'partial', 'new',
]);

/**
 * Replaces comments, string/char literals and preprocessor lines with spaces,
 * keeping offsets and newlines intact.
 */
export function stripNonCode(text: string): string {
  const out = text.split('');
  const n = text.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < n; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };
  let i = 0;
  let lineStart = true;
  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      lineStart = true;
      i++;
      continue;
    }
    if (lineStart && (c === ' ' || c === '\t')) {
      i++;
      continue;
    }
    if (lineStart && c === '#') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      blank(i, j);
      i = j;
      continue;
    }
    lineStart = false;
    if (c === '/' && text[i + 1] === '/') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let j = text.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '"' || ((c === '@' || c === '$') && (text[i + 1] === '"' || ((text[i + 1] === '@' || text[i + 1] === '$') && text[i + 2] === '"')))) {
      let j = i;
      let verbatim = false;
      while (text[j] === '@' || text[j] === '$') {
        if (text[j] === '@') verbatim = true;
        j++;
      }
      // Raw string literal: three or more quotes.
      let quotes = 0;
      while (text[j + quotes] === '"') quotes++;
      if (quotes >= 3) {
        const fence = '"'.repeat(quotes);
        let end = text.indexOf(fence, j + quotes);
        end = end < 0 ? n : end + quotes;
        blank(i, end);
        i = end;
        continue;
      }
      j++; // opening quote
      while (j < n) {
        const d = text[j];
        if (verbatim) {
          if (d === '"') {
            if (text[j + 1] === '"') { j += 2; continue; }
            j++;
            break;
          }
        } else {
          if (d === '\\') { j += 2; continue; }
          if (d === '"') { j++; break; }
          if (d === '\n') break;
        }
        j++;
      }
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '\'') {
      let j = i + 1;
      while (j < n && text[j] !== '\'' && text[j] !== '\n') {
        if (text[j] === '\\') j++;
        j++;
      }
      blank(i, j + 1);
      i = j + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}

function tokenize(clean: string): Token[] {
  const tokens: Token[] = [];
  const n = clean.length;
  let i = 0;
  while (i < n) {
    const c = clean[i];
    if (c <= ' ' || c === '﻿') { i++; continue; }
    if (/[A-Za-z_@]/.test(c) || c > '\x7f') {
      const start = i;
      i++;
      while (i < n && (/[\w]/.test(clean[i]) || clean[i] > '\x7f')) i++;
      tokens.push({ kind: 'id', value: clean.slice(start, i).replace(/^@/, ''), pos: start });
      continue;
    }
    if (/[0-9]/.test(c)) {
      i++;
      while (i < n && /[\w.]/.test(clean[i])) i++;
      continue;
    }
    tokens.push({ kind: 'punct', value: c, pos: i });
    i++;
  }
  return tokens;
}

function isIdentifier(t: Token | undefined): boolean {
  return !!t && t.kind === 'id' && !KEYWORDS.has(t.value);
}

/** Removes generic arguments and `global::` from a type reference: `global::A.B<C<D>>` -> `A.B`. */
export function stripGenerics(ref: string): string {
  let depth = 0;
  let out = '';
  for (const ch of ref) {
    if (ch === '<') depth++;
    else if (ch === '>') depth--;
    else if (depth === 0) out += ch;
  }
  return out.replace(/^global::/, '').replace(/\s+/g, '');
}

const BUILTIN_TYPES = new Set([
  'bool', 'byte', 'sbyte', 'char', 'decimal', 'double', 'float', 'int', 'uint', 'long', 'ulong', 'short', 'ushort', 'object', 'string', 'void',
]);

/** Recognizes `Type Name` followed by `(`, `<T>(`, `{`, `=>`, `=` or `;`, and constructors. */
function memberKindAt(tokens: Token[], i: number, typeName: string): MemberDecl['kind'] | undefined {
  const previous = tokens[i - 1];
  const isConstructor = tokens[i].value === typeName && tokens[i + 1]?.value === '(';
  const afterType =
    !!previous &&
    ((previous.kind === 'id' && (!KEYWORDS.has(previous.value) || BUILTIN_TYPES.has(previous.value))) ||
      (previous.value === '>' && tokens[i - 2]?.value !== '=') ||
      (previous.value === ']' && (tokens[i - 2]?.value === '[' || tokens[i - 2]?.value === ',')) ||
      previous.value === '?');
  if (isConstructor ? previous?.value === 'new' || previous?.value === '~' : !afterType) return undefined;
  let k = i + 1;
  if (tokens[k]?.value === '<') {
    let depth = 0;
    for (; k < tokens.length; k++) {
      if (tokens[k].value === '<') depth++;
      else if (tokens[k].value === '>' && --depth === 0) { k++; break; }
    }
    return tokens[k]?.value === '(' ? 'method' : undefined;
  }
  if (tokens[k]?.value === '(') return 'method';
  if (tokens[k]?.value === '{' || (tokens[k]?.value === '=' && tokens[k + 1]?.value === '>')) return 'property';
  if (tokens[k]?.value === '=' || tokens[k]?.value === ';' || tokens[k]?.value === ',') return 'field';
  return undefined;
}

export function scanCSharp(text: string): CSharpFileInfo {
  const clean = stripNonCode(text);
  const tokens = tokenize(clean);
  const usings: string[] = [];
  const types: TypeDecl[] = [];
  const scopes: Scope[] = [];
  const stack: Scope[] = [];
  let fileNamespace = '';
  let pendingType: TypeDecl | undefined;
  let pendingNamespace: string | undefined;

  const currentNamespace = () => {
    const parts = fileNamespace ? [fileNamespace] : [];
    for (const s of stack) if (s.kind === 'namespace' && s.name) parts.push(s.name);
    return parts.join('.');
  };
  const currentType = (): TypeDecl | undefined => {
    for (let k = stack.length - 1; k >= 0; k--) if (stack[k].kind === 'type') return stack[k].type;
    return undefined;
  };
  const readQualifiedName = (from: number): { name: string; next: number } => {
    let k = from;
    let name = '';
    while (tokens[k]?.kind === 'id') {
      name += tokens[k].value;
      if (tokens[k + 1]?.value === '.' && tokens[k + 2]?.kind === 'id') {
        name += '.';
        k += 2;
      } else {
        k++;
        break;
      }
    }
    return { name, next: k };
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'id') {
      const top = stack[stack.length - 1];
      const atFileLevel = !stack.some((s) => s.kind !== 'namespace');

      if (t.value === 'using' && atFileLevel && types.length === 0 && tokens[i - 1]?.value !== '(') {
        let k = i + 1;
        if (tokens[k]?.value === 'static') continue;
        const { name, next } = readQualifiedName(k);
        if (name && tokens[next]?.value === ';') usings.push(name);
        continue;
      }
      if (t.value === 'namespace' && atFileLevel) {
        const { name, next } = readQualifiedName(i + 1);
        if (tokens[next]?.value === ';') {
          fileNamespace = name;
        } else {
          pendingNamespace = name;
        }
        i = next - 1;
        continue;
      }
      if (TYPE_KEYWORDS.has(t.value)) {
        let k = i + 1;
        let kind = t.value as TypeKind;
        if (kind === 'record' && (tokens[k]?.value === 'struct' || tokens[k]?.value === 'class')) {
          k++;
        }
        if (!isIdentifier(tokens[k])) continue;
        const nameTok = tokens[k];
        k++;
        let arity = 0;
        if (tokens[k]?.value === '<') {
          let depth = 0;
          arity = 1;
          for (; k < tokens.length; k++) {
            const v = tokens[k].value;
            if (v === '<') depth++;
            else if (v === '>') { depth--; if (depth === 0) { k++; break; } }
            else if (v === ',' && depth === 1) arity++;
          }
        }
        // Skip primary constructor parameters.
        if (tokens[k]?.value === '(') {
          let depth = 0;
          for (; k < tokens.length; k++) {
            if (tokens[k].value === '(') depth++;
            else if (tokens[k].value === ')') { depth--; if (depth === 0) { k++; break; } }
          }
        }
        const baseTypes: string[] = [];
        if (tokens[k]?.value === ':') {
          k++;
          let current = '';
          let angle = 0;
          let paren = 0;
          for (; k < tokens.length; k++) {
            const tk = tokens[k];
            if (angle === 0 && paren === 0 && (tk.value === '{' || tk.value === ';' || tk.value === 'where')) break;
            if (tk.value === '<') angle++;
            else if (tk.value === '>') angle--;
            else if (tk.value === '(') paren++;
            else if (tk.value === ')') paren--;
            if (tk.value === ',' && angle === 0 && paren === 0) {
              baseTypes.push(stripGenerics(current));
              current = '';
            } else if (paren === 0) {
              current += tk.value;
            }
          }
          if (current) baseTypes.push(stripGenerics(current));
        }
        const decl: TypeDecl = {
          name: nameTok.value,
          arity,
          kind,
          namespace: currentNamespace(),
          baseTypes: baseTypes.filter(Boolean),
          nameOffset: nameTok.pos,
          bodyStart: -1,
          bodyEnd: -1,
          parent: currentType(),
          methods: new Set(),
          members: [],
        };
        types.push(decl);
        pendingType = decl;
        i = k - 1;
        continue;
      }
      if (top?.kind === 'type' && tokens[i + 1]?.value === '(' && !KEYWORDS.has(t.value)) {
        top.type!.methods.add(t.value);
      }
      if (top?.kind === 'type' && top.type!.kind !== 'enum' && !KEYWORDS.has(t.value)) {
        const kind = memberKindAt(tokens, i, top.type!.name);
        if (kind) top.type!.members.push({ name: t.value, kind, nameOffset: t.pos });
      }
      continue;
    }

    if (t.value === '{') {
      let scope: Scope;
      if (pendingType) {
        pendingType.bodyStart = t.pos;
        scope = { kind: 'type', type: pendingType, name: pendingType.name, start: t.pos, end: clean.length };
        pendingType = undefined;
      } else if (pendingNamespace !== undefined) {
        scope = { kind: 'namespace', name: pendingNamespace, start: t.pos, end: clean.length };
        pendingNamespace = undefined;
      } else {
        scope = { kind: 'block', start: t.pos, end: clean.length };
      }
      stack.push(scope);
      scopes.push(scope);
    } else if (t.value === '}') {
      const scope = stack.pop();
      if (scope) {
        scope.end = t.pos;
        if (scope.type) scope.type.bodyEnd = t.pos;
      }
    } else if (t.value === ';') {
      pendingType = undefined;
    }
  }
  for (const s of stack) if (s.type) s.type.bodyEnd = clean.length;
  return { usings, fileNamespace, types, scopes };
}

export interface MemberContext {
  /** The type whose body directly contains the offset (i.e. member-declaration position). */
  type: TypeDecl;
}

/** Returns the enclosing type if `offset` is directly inside a type body (not inside a method body). */
export function getMemberContext(info: CSharpFileInfo, offset: number): MemberContext | undefined {
  let innermost: Scope | undefined;
  for (const s of info.scopes) {
    if (s.start < offset && offset <= s.end) {
      if (!innermost || s.start >= innermost.start) innermost = s;
    }
  }
  if (innermost?.kind === 'type' && innermost.type) return { type: innermost.type };
  return undefined;
}

/** Namespace that encloses `offset`. */
export function namespaceAt(info: CSharpFileInfo, offset: number): string {
  const parts = info.fileNamespace ? [info.fileNamespace] : [];
  for (const s of info.scopes) {
    if (s.kind === 'namespace' && s.name && s.start < offset && offset <= s.end) parts.push(s.name);
  }
  return parts.join('.');
}

/** Top-level (non-nested) type declarations. */
export function topLevelTypes(info: CSharpFileInfo): TypeDecl[] {
  return info.types.filter((t) => !t.parent);
}
