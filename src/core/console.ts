import * as path from 'path';

/** Makes `(at Assets/Foo.cs:12)` clickable by turning it into an absolute path. */
export function linkifyStack(text: string, projectRoot: string): string {
  return text.replace(/\(at ((?:Assets|Packages|Library)\/[^:)]+):(\d+)\)/g, (_, file: string, line: string) => {
    return `(at ${path.join(projectRoot, file)}:${line})`;
  });
}
