/**
 * Makes contact sheets of the captures, so the author can review them by eye before writing.
 *
 *   bun contact-sheet.ts <content-dir> [--first] [--rows 5]
 *
 * By default every brand is a row: first screen, the next two screens and the hero crop. With --first the
 * sheet is a grid of first screens only. Writes <content-dir>/captures/sheet-N.jpg and prints the paths.
 * Failed captures are shown as a red tile with the reason.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exec } from './lib/browser.ts';
import { args } from './lib/cli.ts';

interface Entry {
  id: string;
  name: string;
  status: string;
  problems: string[];
  files: Record<string, string>;
}

const TILE = { width: 480, height: 300 };
const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';

function tile(root: string, entry: Entry, file: string | undefined, label: string): string[] {
  const path = file ? join(root, entry.id, file) : '';
  const source =
    path && existsSync(path)
      ? [path, '-resize', `${TILE.width}x`, '-gravity', 'north', '-crop', `${TILE.width}x${TILE.height}+0+0`, '+repage']
      : ['-size', `${TILE.width}x${TILE.height}`, `xc:${entry.status === 'failed' ? '#C62828' : '#E6E3DE'}`];
  const color = entry.status === 'failed' ? '#C62828' : entry.status === 'warn' ? '#8A5A00' : '#141414';
  return [
    '(',
    ...source,
    '-background',
    'white',
    '-gravity',
    'northwest',
    '-extent',
    `${TILE.width}x${TILE.height}`,
    '-bordercolor',
    '#CFCBC4',
    '-border',
    '1',
    '-gravity',
    'south',
    '-background',
    'white',
    '-splice',
    '0x34',
    '-fill',
    color,
    ...(existsSync(FONT) ? ['-font', FONT] : []),
    '-pointsize',
    '15',
    '-gravity',
    'southwest',
    '-annotate',
    '+6+9',
    label.slice(0, 58),
    ')',
  ];
}

async function montage(tiles: string[][], columns: number, out: string): Promise<void> {
  const rows: string[] = [];
  for (let i = 0; i < tiles.length; i += columns) {
    rows.push('(', ...tiles.slice(i, i + columns).flat(), '+append', ')');
  }
  const result = await exec(['magick', ...rows, '-background', 'white', '-append', '-quality', '82', out], {
    timeout: 120_000,
  });
  if (!result.ok) throw new Error(`magick failed: ${result.stderr.trim().slice(0, 400)}`);
}

const { positionals, values } = args({ first: 'boolean', rows: 'string' });
const root = join(resolve(positionals[0] ?? '.'), 'captures');
if (!existsSync(root)) throw new Error(`No captures in ${root}: run capture.ts first`);
const entries: Entry[] = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'data.json')))
  .map((d) => JSON.parse(readFileSync(join(root, d.name, 'data.json'), 'utf8')) as Entry)
  .sort((a, b) => a.id.localeCompare(b.id));
if (!entries.length) throw new Error(`No captured brands in ${root}`);
for (const old of readdirSync(root).filter((f) => /^sheet-\d+\.jpg$/.test(f))) rmSync(join(root, old));

const note = (e: Entry) =>
  e.status === 'ok' ? '' : ` · ${e.status === 'failed' ? 'FAILED' : 'check'}: ${e.problems[0] ?? ''}`;
const sheets: string[] = [];
if (values.first) {
  const perSheet = 16;
  for (let i = 0; i < entries.length; i += perSheet) {
    const out = join(root, `sheet-${sheets.length + 1}.jpg`);
    const tiles = entries.slice(i, i + perSheet).map((e) => tile(root, e, e.files.first, `${e.name}${note(e)}`));
    await montage(tiles, 4, out);
    sheets.push(out);
  }
} else {
  const perSheet = Number(values.rows ?? 5);
  for (let i = 0; i < entries.length; i += perSheet) {
    const out = join(root, `sheet-${sheets.length + 1}.jpg`);
    const tiles = entries
      .slice(i, i + perSheet)
      .flatMap((e) => [
        tile(root, e, e.files.first ?? e.files.problem, `${e.name}${note(e)}`),
        tile(root, e, e.files['screen-2'], `${e.id} / screen 2`),
        tile(root, e, e.files['screen-3'], `${e.id} / screen 3`),
        tile(root, e, e.files.headline, `${e.id} / hero text crop`),
      ]);
    await montage(tiles, 4, out);
    sheets.push(out);
  }
}
console.log(`${entries.length} brands on ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}:`);
for (const sheet of sheets) console.log(sheet);
const failed = entries.filter((e) => e.status === 'failed');
if (failed.length) console.log(`Failed: ${failed.map((e) => `${e.id} (${e.problems[0]})`).join('; ')}`);
