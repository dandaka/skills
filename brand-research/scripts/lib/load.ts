import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Research } from './types.ts';

export interface Loaded {
  dir: string;
  file: string;
  /** Not yet validated: run `checkContent` before trusting the shape. */
  content: Research;
}

/** Reads `content.ts` (default export) or `content.json` from a content folder. */
export async function loadContent(dirArg: string): Promise<Loaded> {
  const dir = resolve(dirArg);
  const ts = join(dir, 'content.ts');
  const json = join(dir, 'content.json');
  if (existsSync(ts)) {
    // The query defeats the module cache when the file changed within one process.
    const module = await import(`${pathToFileURL(ts).href}?t=${Date.now()}`);
    if (!module.default) throw new Error(`${ts} has no default export`);
    return { dir, file: ts, content: module.default as Research };
  }
  if (existsSync(json)) return { dir, file: json, content: JSON.parse(readFileSync(json, 'utf8')) as Research };
  throw new Error(`No content.ts or content.json in ${dir}`);
}

/** `a/b/first.webp` becomes `a/b/first-720.webp`. */
export function smallVariant(path: string): string {
  return path.replace(/(\.[a-z0-9]+)$/i, '-720$1');
}
