/** Image work through ImageMagick and cwebp, which the machine provides. */

import { exec } from './browser.ts';
import { hueName } from './color.ts';

async function must(cmd: string[]): Promise<string> {
  const result = await exec(cmd, { timeout: 60_000 });
  if (!result.ok) throw new Error(`${cmd[0]} failed: ${result.stderr.trim().slice(0, 300)}`);
  return result.stdout;
}

export interface WebpOptions {
  quality?: number;
  /** Resize to this width, keeping the ratio. */
  width?: number;
  /** Crop from the top-left to at most this size before resizing. */
  crop?: { x?: number; y?: number; width: number; height: number };
}

export async function toWebp(from: string, to: string, opts: WebpOptions = {}): Promise<void> {
  const args = ['cwebp', '-quiet', '-q', String(opts.quality ?? 78), '-m', '4'];
  if (opts.crop) {
    args.push(
      '-crop',
      String(opts.crop.x ?? 0),
      String(opts.crop.y ?? 0),
      String(opts.crop.width),
      String(opts.crop.height),
    );
  }
  if (opts.width) args.push('-resize', String(opts.width), '0');
  await must([...args, from, '-o', to]);
}

export async function size(file: string): Promise<{ width: number; height: number }> {
  const [width, height] = (await must(['magick', 'identify', '-format', '%w %h', `${file}[0]`]))
    .trim()
    .split(' ')
    .map(Number);
  return { width: width ?? 0, height: height ?? 0 };
}

/** Standard deviation of the grey image, 0 (one flat colour) to about 0.5. */
export async function deviation(
  file: string,
  crop?: { x: number; y: number; width: number; height: number },
): Promise<number> {
  const area = crop ? ['-crop', `${crop.width}x${crop.height}+${crop.x}+${crop.y}`, '+repage'] : [];
  const out = await must([
    'magick',
    file,
    ...area,
    '-colorspace',
    'Gray',
    '-format',
    '%[fx:standard_deviation]',
    'info:',
  ]);
  return Number.parseFloat(out) || 0;
}

export interface PaletteColor {
  hex: string;
  /** Share of the image, 0 to 1. */
  share: number;
  hue: string;
}

/** The dominant colours of an image, largest first. */
export async function palette(
  file: string,
  colors = 8,
  crop?: { x: number; y: number; width: number; height: number },
): Promise<PaletteColor[]> {
  const out = await must([
    'magick',
    file,
    ...(crop ? ['-crop', `${crop.width}x${crop.height}+${crop.x}+${crop.y}`, '+repage'] : []),
    '-resize',
    '240x150!',
    '-alpha',
    'off',
    '+dither',
    '-colors',
    String(colors),
    '-depth',
    '8',
    '-format',
    '%c',
    'histogram:info:',
  ]);
  return parseHistogram(out);
}

export function parseHistogram(out: string): PaletteColor[] {
  const rows = [...out.matchAll(/^\s*(\d+):.*?(#[0-9A-Fa-f]{6})/gm)].map((m) => ({
    count: Number(m[1]),
    hex: (m[2] as string).toUpperCase(),
  }));
  const total = rows.reduce((sum, r) => sum + r.count, 0) || 1;
  return rows
    .sort((a, b) => b.count - a.count)
    .map((r) => ({ hex: r.hex, share: Math.round((r.count / total) * 1000) / 1000, hue: hueName(r.hex) }));
}
