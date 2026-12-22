/** Builds the static site of a content folder into an output folder. */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { type FontFile, resolveFont } from './fonts.ts';
import { smallVariant } from './load.ts';
import { type Assets, renderPage, renderShare, usedFonts } from './render.ts';
import type { Research } from './types.ts';

const SKILL = resolve(import.meta.dir, '../..');
const SITE = join(SKILL, 'assets/site');
const FONTS = join(SKILL, 'assets/fonts');

export interface BuildResult {
  out: string;
  images: number;
  fonts: number;
  bytes: number;
  /** Paths the content refers to that are not in the content folder. */
  missing: string[];
}

function stamp(file: string): string {
  return createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 8);
}

function copyIfChanged(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to)) {
    const [a, b] = [statSync(from), statSync(to)];
    if (a.size === b.size && a.mtimeMs <= b.mtimeMs) return;
  }
  copyFileSync(from, to);
}

/** Removes files of `dir` that this build did not write. */
function prune(dir: string, keep: Set<string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) if (!keep.has(name)) rmSync(join(dir, name), { recursive: true });
}

function folderSize(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    total += stat.isDirectory() ? folderSize(path) : stat.size;
  }
  return total;
}

export function buildSite(content: Research, dir: string, out: string): BuildResult {
  mkdirSync(out, { recursive: true });
  const images = new Map<string, string>();
  const missing: string[] = [];
  const register = (path: string): string | undefined => {
    const from = join(dir, path);
    if (!existsSync(from)) {
      if (!missing.includes(path)) missing.push(path);
      return undefined;
    }
    const name = path.replace(/^\.\//, '').replaceAll('/', '-');
    images.set(name, from);
    return `img/${name}`;
  };

  const fontFiles = new Map<string, FontFile>();
  const { list } = usedFonts(content);
  const families = [...list];
  for (const section of content.sections) {
    if (section.type !== 'directions') continue;
    for (const d of section.items) families.push(resolveFont(d.type.display), resolveFont(d.type.text));
  }
  const fontCss = [...new Set(families.map((f) => f.css))].join('\n');
  for (const font of families) for (const file of font.files) fontFiles.set(file.name, file);

  const cssName = `site.${stamp(join(SITE, 'site.css'))}.css`;
  const jsName = `site.${stamp(join(SITE, 'site.js'))}.js`;
  const markPath = content.meta.mark ? join(dir, content.meta.mark) : undefined;
  const assets: Assets = {
    image: register,
    small: (path) => (existsSync(join(dir, smallVariant(path))) ? register(smallVariant(path)) : undefined),
    probe: (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : ''),
    mark: markPath && existsSync(markPath) ? readFileSync(markPath, 'utf8').replace(/<\?xml[^>]*>/, '') : undefined,
    css: cssName,
    js: jsName,
    share: existsSync(join(out, 'share.jpg')),
  };

  const html = renderPage(content, assets, fontCss);
  writeFileSync(join(out, 'index.html'), html);
  writeFileSync(join(out, 'share.html'), renderShare(content, fontCss));
  copyFileSync(join(SITE, 'site.css'), join(out, cssName));
  copyFileSync(join(SITE, 'site.js'), join(out, jsName));
  const { cover, coverText } = usedFonts(content).theme.colors;
  const letter = [...content.meta.brand][0] ?? '';
  writeFileSync(
    join(out, 'favicon.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${cover}"/><text x="16" y="23" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="20" fill="${coverText}">${letter.toUpperCase().replace(/[<&]/g, '')}</text></svg>\n`,
  );
  writeFileSync(join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  writeFileSync(join(out, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow, noarchive\n');

  for (const [name, from] of images) copyIfChanged(from, join(out, 'img', name));
  for (const file of fontFiles.values()) {
    copyIfChanged(
      file.origin === 'bundled' ? join(FONTS, file.path) : join(dir, file.path),
      join(out, 'fonts', file.name),
    );
  }
  prune(join(out, 'img'), new Set(images.keys()));
  prune(join(out, 'fonts'), new Set(fontFiles.keys()));
  prune(
    out,
    new Set([
      'index.html',
      'share.html',
      'share.jpg',
      cssName,
      jsName,
      'favicon.svg',
      'robots.txt',
      '_headers',
      'img',
      'fonts',
    ]),
  );
  return { out, images: images.size, fonts: fontFiles.size, bytes: folderSize(out), missing };
}
