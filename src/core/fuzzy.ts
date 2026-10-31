/** Case-insensitive match: first letter must match, the rest is a subsequence (like VS Code's own filter). */
export function fuzzyMatches(word: string, name: string): boolean {
  if (!word) return true;
  const w = word.toLowerCase();
  const n = name.toLowerCase();
  if (w[0] !== n[0]) return false;
  let j = 1;
  for (let k = 1; k < n.length && j < w.length; k++) if (n[k] === w[j]) j++;
  return j === w.length;
}
