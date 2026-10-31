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
