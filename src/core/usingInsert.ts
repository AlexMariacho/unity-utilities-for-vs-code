import { stripNonCode } from './csharpSource';

export interface UsingInsertion {
  /** Zero-based line to insert before. */
  line: number;
  text: string;
}

const USING_LINE = /^\s*(?:global\s+)?using\s+([A-Za-z_][\w.]*)\s*;\s*$/;

/** Sort key matching the .NET default `dotnet_sort_system_directives_first = true`. */
function sortKey(ns: string): string {
  return (ns === 'System' || ns.startsWith('System.') ? '0' : '1') + ns.toLowerCase();
}

/**
 * Computes where to insert `using <ns>;` so that the using block stays sorted.
 * Returns undefined when the namespace is already imported.
 */
export function computeUsingInsertion(text: string, ns: string, existingUsings: string[]): UsingInsertion | undefined {
  if (!ns || existingUsings.includes(ns)) return undefined;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = stripNonCode(text).split(/\r?\n/);
  const usingLines: { line: number; ns: string }[] = [];
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    const m = USING_LINE.exec(l);
    if (m) usingLines.push({ line: k, ns: m[1] });
    else if (l.trim() !== '' && !/^\s*(?:global\s+)?using\b/.test(l)) break;
  }
  const directive = `using ${ns};${eol}`;
  if (usingLines.length) {
    const key = sortKey(ns);
    const before = usingLines.find((u) => sortKey(u.ns) > key);
    if (before) return { line: before.line, text: directive };
    return { line: usingLines[usingLines.length - 1].line + 1, text: directive };
  }
  // No usings yet: insert at the top, after a leading header comment separated by a blank line.
  const raw = text.split(/\r?\n/);
  let k = 0;
  while (k < raw.length && /^\s*(\/\/|\/\*|\*)/.test(raw[k])) k++;
  const line = k > 0 && k < raw.length && raw[k].trim() === '' ? k + 1 : 0;
  return { line, text: directive + eol };
}
