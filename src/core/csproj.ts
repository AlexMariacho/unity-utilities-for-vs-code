import * as path from 'path';

/** What we need from a Unity-generated .csproj. */
export interface CsprojInfo {
  file: string;
  assemblyName: string;
  compileFiles: string[];
  references: string[];
  projectReferences: string[];
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function resolveFrom(dir: string, p: string): string {
  return path.resolve(dir, decodeXml(p).replace(/\\/g, '/'));
}

/** Normalized key for path comparisons (case-insensitive on Windows). */
export function pathKey(p: string): string {
  const n = path.resolve(p);
  return process.platform === 'win32' ? n.toLowerCase() : n;
}

export function parseCsproj(text: string, file: string): CsprojInfo {
  const dir = path.dirname(file);
  const assemblyName = /<AssemblyName>([^<]+)<\/AssemblyName>/.exec(text)?.[1] ?? path.basename(file, '.csproj');
  const compileFiles = [...text.matchAll(/<Compile\s+Include="([^"]+)"/g)].map((m) => resolveFrom(dir, m[1]));
  const references: string[] = [];
  for (const m of text.matchAll(/<Reference\s+Include="[^"]*"\s*>([\s\S]*?)<\/Reference>/g)) {
    const hint = /<HintPath>([^<]+)<\/HintPath>/.exec(m[1]);
    if (hint) references.push(resolveFrom(dir, hint[1]));
  }
  const projectReferences = [...text.matchAll(/<ProjectReference\s+Include="([^"]+)"/g)].map((m) => resolveFrom(dir, m[1]));
  return { file, assemblyName: decodeXml(assemblyName), compileFiles, references, projectReferences };
}

function encodeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Adds and removes `<Compile>` items of a Unity-generated project so that the C# server sees file
 * changes before Unity regenerates it. Returns undefined when there is nothing to change.
 */
export function updateCompileItems(text: string, file: string, added: string[], removed: string[]): string | undefined {
  // Hand-written projects are not ours to edit.
  if (!/Generated file, do not modify|<UnityVersion>|<UnityProjectGenerator|ProjectCapability Include="Unity"/.test(text)) return undefined;
  const dir = path.dirname(file);
  const drop = new Set(removed.map(pathKey));
  let result = text.replace(/^[ \t]*<Compile\s+Include="([^"]+)"\s*\/>[ \t]*\r?\n/gm, (line, include: string) =>
    drop.has(pathKey(resolveFrom(dir, include))) ? '' : line,
  );
  const present = new Set(parseCsproj(result, file).compileFiles.map(pathKey));
  const missing = added.filter((f) => !present.has(pathKey(f)));
  if (missing.length) {
    const items = [...result.matchAll(/^([ \t]*)<Compile\s+Include="([^"]+)"\s*\/>[ \t]*\r?\n/gm)];
    const last = items[items.length - 1];
    if (last) {
      const eol = last[0].endsWith('\r\n') ? '\r\n' : '\n';
      const separator = last[2].includes('/') ? '/' : '\\';
      const at = last.index! + last[0].length;
      const lines = missing.map((f) => `${last[1]}<Compile Include="${encodeXml(path.relative(dir, f).split(/[\\/]/).join(separator))}" />${eol}`);
      result = result.slice(0, at) + lines.join('') + result.slice(at);
    }
  }
  return result === text ? undefined : result;
}

/** Name of the predefined Unity assembly a script outside of any .asmdef compiles into. */
export function predefinedAssembly(relativePath: string): string | undefined {
  const parts = relativePath.split(/[\\/]/);
  if (parts[0] !== 'Assets') return undefined;
  const firstPass = ['Plugins', 'Standard Assets', 'Pro Standard Assets'].includes(parts[1]);
  const editor = parts.slice(1, -1).includes('Editor');
  return `Assembly-CSharp${editor ? '-Editor' : ''}${firstPass ? '-firstpass' : ''}`;
}
