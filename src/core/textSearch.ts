export interface SearchOptions {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface TextMatch {
  /** Zero-based. */
  line: number;
  character: number;
  length: number;
  lineText: string;
}

/** Throws SyntaxError for an invalid user pattern. */
export function buildSearchPattern(options: SearchOptions): RegExp {
  let source = options.regex ? options.query : options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (options.wholeWord) {
    // Unlike \b, also works for queries that start or end with punctuation.
    source = `(?<!\\w)(?:${source})(?!\\w)`;
  }
  return new RegExp(source, options.matchCase ? 'gm' : 'gim');
}

/** Single-line matches of a global pattern, in document order. */
export function findMatches(text: string, pattern: RegExp, limit: number): TextMatch[] {
  const result: TextMatch[] = [];
  pattern.lastIndex = 0;
  let line = 0;
  let lineStart = 0;
  for (let m = pattern.exec(text); m && result.length < limit; m = pattern.exec(text)) {
    if (!m[0].length) {
      pattern.lastIndex++;
      continue;
    }
    for (let nl = text.indexOf('\n', lineStart); nl >= 0 && nl < m.index; nl = text.indexOf('\n', lineStart)) {
      line++;
      lineStart = nl + 1;
    }
    let lineEnd = text.indexOf('\n', m.index);
    if (lineEnd < 0) lineEnd = text.length;
    if (lineEnd > lineStart && text[lineEnd - 1] === '\r') lineEnd--;
    result.push({
      line,
      character: m.index - lineStart,
      length: Math.max(1, Math.min(m[0].length, lineEnd - m.index)),
      lineText: text.slice(lineStart, lineEnd),
    });
  }
  return result;
}

/** Rider-style file mask: comma-separated globs over the file name, `!` excludes. Empty matches everything. */
export function compileFileMask(mask: string): (fileName: string) => boolean {
  const toRegex = (glob: string) =>
    new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  const parts = mask.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
  const include = parts.filter((p) => !p.startsWith('!')).map(toRegex);
  const exclude = parts.filter((p) => p.startsWith('!')).map((p) => toRegex(p.slice(1)));
  return (name) => (!include.length || include.some((r) => r.test(name))) && !exclude.some((r) => r.test(name));
}

/** Trims indentation and very long lines around a match for one-line display. */
export function compactLine(lineText: string, character: number, length: number, max = 220): { text: string; start: number; end: number } {
  const indent = Math.min(lineText.length - lineText.trimStart().length, character);
  let from = indent;
  let prefix = '';
  if (character - from > max / 2) {
    from = character - 40;
    prefix = '…';
  }
  const text = prefix + lineText.slice(from, from + max).trimEnd();
  const start = character - from + prefix.length;
  return { text, start, end: Math.min(text.length, start + length) };
}
