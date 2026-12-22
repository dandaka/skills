/** Colour maths for themes, swatches and checks. HEX in, HEX out. */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isHex(value: string): boolean {
  return HEX.test(value);
}

export function parseHex(value: string): Rgb {
  if (!isHex(value)) throw new Error(`Not a HEX colour: ${value}`);
  const hex = value.length === 4 ? [...value.slice(1)].map((c) => c + c).join('') : value.slice(1);
  const n = Number.parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/** `#abc` and `#aabbcc` become `#AABBCC`. */
export function normalizeHex(value: string): string {
  return toHex(parseHex(value));
}

export function luminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on the colour. */
export function textOn(hex: string, dark = '#111111', light = '#FFFFFF'): string {
  return contrast(hex, dark) >= contrast(hex, light) ? dark : light;
}

export function mix(a: string, b: string, share: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex({ r: x.r + (y.r - x.r) * share, g: x.g + (y.g - x.g) * share, b: x.b + (y.b - x.b) * share });
}

export function toHsl(hex: string): { h: number; s: number; l: number } {
  const { r, g, b } = parseHex(hex);
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === rn ? ((gn - bn) / d) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l };
}

export type Hue = 'neutral' | 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'violet' | 'pink';

const HUES: [limit: number, name: Hue][] = [
  [18, 'red'],
  [45, 'orange'],
  [68, 'yellow'],
  [168, 'green'],
  [195, 'teal'],
  [250, 'blue'],
  [290, 'violet'],
  [345, 'pink'],
  [360, 'red'],
];

/** A rough hue family, for grouping a category's colours. Dark, pale and grey colours are neutral. */
export function hueName(hex: string): Hue {
  const { r, g, b } = parseHex(hex);
  const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const { h, l } = toHsl(hex);
  if (chroma < 0.12 || l < 0.08) return 'neutral';
  return (HUES.find(([limit]) => h < limit) as [number, Hue])[1];
}
