/**
 * Builds the static site of a content folder.
 *
 *   bun build.ts <content-dir> [--out <dir>] [--force]
 *
 * Writes <content-dir>/dist by default. Refuses to build content with validation errors unless --force.
 * The output works under any path (all URLs are relative) and copies only the images the page uses.
 */
import { join, resolve } from 'node:path';
import { args, printIssues, validate } from './lib/cli.ts';
import { loadContent } from './lib/load.ts';
import { buildSite } from './lib/site.ts';

const started = performance.now();
const { positionals, values } = args({ out: 'string', force: 'boolean' });
const loaded = await loadContent(positionals[0] ?? '.');
const { errors } = printIssues(validate(loaded).filter((i) => i.level === 'error'));
if (errors && !values.force) {
  console.error(
    `\nNot built: ${errors} error${errors === 1 ? '' : 's'}. Fix them, or pass --force to see the page anyway.`,
  );
  process.exit(1);
}
const out = resolve(values.out ?? join(loaded.dir, 'dist'));
const result = buildSite(loaded.content, loaded.dir, out);
for (const path of result.missing) console.error(`missing image: ${path}`);
console.log(
  `Built ${out}/index.html: ${result.images} images, ${result.fonts} font files, ${(result.bytes / 1e6).toFixed(1)} MB, ${Math.round(performance.now() - started)} ms`,
);
