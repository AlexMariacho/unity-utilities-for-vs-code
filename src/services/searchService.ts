import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { pathKey } from '../core/csproj';
import { SearchOptions, TextMatch, buildSearchPattern, compileFileMask, findMatches } from '../core/textSearch';
import { pool, walkFiles } from './fileWalk';
import { UnityProject } from './unityProject';

export type SearchScope = 'solution' | 'project' | 'directory' | 'openFiles' | 'currentFile';

export interface SearchRequest extends SearchOptions {
  scope: SearchScope;
  /** Absolute folder for the `directory` scope. */
  directory?: string;
  /** Empty when the mask is switched off. */
  mask: string;
  includeNonSolution: boolean;
}

export interface FileMatches {
  file: string;
  matches: TextMatch[];
}

export const MAX_RESULTS = 2000;
const MAX_FILE_SIZE = 4 * 1024 * 1024;
const TEXT_FILE = /\.(cs|shader|hlsl|cginc|glsl|compute|json|xml|ya?ml|txt|md|csv|asmdef|asmref|uxml|uss|inputactions|rsp|tt)$/i;
/** Serialized Unity files are huge and noisy: searched only when the file mask asks for them. */
const SERIALIZED_FILE = /\.(unity|prefab|asset|mat|controller|anim|overrideController|playable|shadergraph|shadersubgraph|vfx|meta)$/i;

export class SearchService {
  /** Reads files (unsaved editor contents win) and passes their text on. */
  async forEachText(
    files: string[],
    fn: (file: string, text: string) => void | Promise<void>,
    isCancelled: () => boolean = () => false,
  ): Promise<void> {
    const dirty = new Map(vscode.workspace.textDocuments.filter((d) => d.isDirty && d.uri.scheme === 'file').map((d) => [pathKey(d.uri.fsPath), d]));
    await pool(files, 32, async (file) => {
      if (isCancelled()) return;
      const open = dirty.get(pathKey(file));
      let text = open?.getText();
      if (text === undefined) {
        try {
          const buffer = await fs.readFile(file);
          if (buffer.length > MAX_FILE_SIZE || buffer.subarray(0, 1024).includes(0)) return;
          text = buffer.toString('utf8').replace(/^\uFEFF/, '');
        } catch {
          return; // Deleted meanwhile.
        }
      }
      if (!isCancelled()) await fn(file, text);
    });
  }

  async search(
    project: UnityProject,
    request: SearchRequest,
    activeFile: string | undefined,
    isCancelled: () => boolean,
  ): Promise<{ files: FileMatches[]; truncated: boolean }> {
    const pattern = buildSearchPattern(request);
    const accepts = compileFileMask(request.mask);
    const files = (await this.filesFor(project, request, activeFile)).filter((f) => accepts(path.basename(f)));
    const found: FileMatches[] = [];
    let total = 0;
    await this.forEachText(
      files,
      (file, text) => {
        const matches = findMatches(text, pattern, MAX_RESULTS);
        if (!matches.length) return;
        found.push({ file, matches });
        total += matches.length;
      },
      () => isCancelled() || total >= MAX_RESULTS,
    );
    found.sort((a, b) => a.file.localeCompare(b.file));
    return { files: found, truncated: total >= MAX_RESULTS };
  }

  private async filesFor(project: UnityProject, request: SearchRequest, activeFile: string | undefined): Promise<string[]> {
    const wantsSerialized = request.mask.split(/[,;]/).some((m) => SERIALIZED_FILE.test(m.trim()));
    const isText = (name: string) => TEXT_FILE.test(name) || (wantsSerialized && SERIALIZED_FILE.test(name));
    switch (request.scope) {
      case 'currentFile':
        return activeFile ? [activeFile] : [];
      case 'openFiles':
        return vscode.window.tabGroups.all
          .flatMap((g) => g.tabs)
          .map((t) => t.input)
          .filter((i): i is vscode.TabInputText => i instanceof vscode.TabInputText && i.uri.scheme === 'file')
          .map((i) => i.uri.fsPath)
          .filter((f, i, all) => all.indexOf(f) === i);
      case 'directory':
        return request.directory ? walkFiles(request.directory, isText) : [];
      case 'project': {
        const owner = activeFile ? project.model.ownerOf(activeFile) : undefined;
        return owner ? owner.compileFiles : [];
      }
      case 'solution': {
        const scripts = project.scripts();
        if (!request.includeNonSolution && !wantsSerialized) return scripts;
        const other = await Promise.all(['Assets', 'Packages', 'ProjectSettings'].map((d) => walkFiles(path.join(project.root, d), isText)));
        return [...new Map([...scripts, ...other.flat()].map((f) => [pathKey(f), f])).values()];
      }
    }
  }
}
