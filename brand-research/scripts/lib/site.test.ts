import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import example from '../../example/content.ts';
import { STRINGS } from './i18n.ts';
import { buildSite } from './site.ts';

const dir = resolve(import.meta.dir, '../../example');
const out = mkdtempSync(join(tmpdir(), 'brand-research-test-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

test('builds the example into a self-contained folder', () => {
  const result = buildSite(example, dir, out);
  expect(result.missing).toEqual([]);
  const html = readFileSync(join(out, 'index.html'), 'utf8');

  // Deployable under any path: no URL starts at the root.
  expect(html.match(/\s(?:src|href|srcset)="\/[^"]*"/g)).toBeNull();
  expect(html).toContain('<meta name="robots" content="noindex, nofollow, noarchive">');
  expect(html).toContain('property="og:title"');
  expect(readFileSync(join(out, '_headers'), 'utf8')).toContain('X-Robots-Tag: noindex');

  // Every section is on the page, numbered after the intro.
  for (const section of example.sections) expect(html).toContain(`id="${section.id}"`);
  expect(html).toContain('<span class="num">01.</span>');

  // Every image and font the page refers to was copied, and nothing else.
  const referred = new Set([...html.matchAll(/(?:src|href)="(img\/[^"]+)"/g)].map((m) => m[1] as string));
  for (const match of html.matchAll(/srcset="([^"]+)"/g)) {
    for (const part of (match[1] as string).split(',')) referred.add(part.trim().split(' ')[0] as string);
  }
  // A bespoke probe's background picture counts too.
  for (const match of html.matchAll(/url\((img\/[^)]+)\)/g)) referred.add(match[1] as string);
  expect([...referred]).toContain('img/images-wall.webp');
  for (const path of referred) expect(existsSync(join(out, path))).toBe(true);
  expect(readdirSync(join(out, 'img')).length).toBe(referred.size);
  expect(readdirSync(join(out, 'img')).some((f) => f.includes('data.json') || f.includes('okra-full'))).toBe(false);
  for (const font of html.matchAll(/url\((fonts\/[^)]+)\)/g))
    expect(existsSync(join(out, font[1] as string))).toBe(true);

  // Probes are sealed in shadow roots; the bespoke one is inlined.
  expect(html.match(/<template shadowrootmode="open">/g)?.length).toBe(10);
  expect(html).toContain('It kept a log while you slept.');
});

test('a rebuild removes images that are no longer used', () => {
  const smaller = structuredClone(example);
  smaller.sections = smaller.sections.filter((s) => s.type !== 'references');
  buildSite(smaller, dir, out);
  expect(readdirSync(join(out, 'img')).some((f) => f.includes('refs-'))).toBe(false);
});

test('the interface speaks Russian when the content does', () => {
  const ru = structuredClone(example);
  ru.meta.lang = 'ru';
  buildSite(ru, dir, out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  expect(html).toContain('<html lang="ru">');
  expect(html).toContain(STRINGS.ru.menu);
  expect(html).toContain('Для Tendril');
  expect(html).toContain('автор не подтверждён');
  expect(html).toContain('4 бренда');
  expect(html).toContain('12.01.2026');
});
