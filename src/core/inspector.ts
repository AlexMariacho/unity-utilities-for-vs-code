import { TypeDecl, stripNonCode } from './csharpSource';

/** Compact summary of Inspector values across objects: `5`, or `5 ×3, 10, 2.5 …`. */
export function summarizeValues(values: string[], maxDistinct = 3): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  if (counts.size === 1) return values[0];
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = sorted.slice(0, maxDistinct).map(([v, n]) => (n > 1 ? `${v} ×${n}` : v));
  return shown.join(', ') + (sorted.length > maxDistinct ? ' …' : '');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Offset of the declaration of field (or auto-property) `name` directly in the body of `type`,
 * i.e. `name` at member level followed by `=`, `;`, `,` or `{`.
 */
export function findMemberDeclaration(text: string, type: TypeDecl, name: string): number | undefined {
  if (type.bodyStart < 0) return undefined;
  const clean = stripNonCode(text);
  const re = new RegExp(`(?<![\\w.])${escapeRegExp(name)}\\s*(=(?!>)|;|,|\\{)`, 'g');
  re.lastIndex = type.bodyStart + 1;
  let m: RegExpExecArray | null;
  let depth = 0;
  let k = type.bodyStart + 1;
  while ((m = re.exec(clean)) && m.index < type.bodyEnd) {
    for (; k < m.index; k++) {
      if (clean[k] === '{') depth++;
      else if (clean[k] === '}') depth--;
    }
    if (depth === 0) return m.index;
  }
  return undefined;
}
