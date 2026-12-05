export interface DependencyEdge { from: string; to: string }

export function dependencyEdges(files: readonly string[], references: readonly DependencyEdge[]): DependencyEdge[] {
  const allowed = new Set(files);
  const seen = new Set<string>();
  return references.filter(({ from, to }) => {
    const key = JSON.stringify([from, to]);
    if (from === to || !allowed.has(from) || !allowed.has(to) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
