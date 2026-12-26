import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Lists files under `dir`. Deliberately independent of `files.exclude`: the settings Unity generates
 * hide scenes, prefabs and .meta files from every workspace API.
 */
export async function walkFiles(dir: string, accept: (name: string) => boolean): Promise<string[]> {
  const result: string[] = [];
  const visit = async (current: string): Promise<void> => {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    const nested: Promise<void>[] = [];
    for (const e of entries) {
      // Unity ignores hidden folders and folders ending with `~`.
      if (e.name.startsWith('.') || e.name.endsWith('~') || e.name === 'node_modules') continue;
      const full = path.join(current, e.name);
      if (e.isDirectory()) nested.push(visit(full));
      else if (accept(e.name)) result.push(full);
    }
    await Promise.all(nested);
  };
  await visit(dir);
  return result.sort();
}

export async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
