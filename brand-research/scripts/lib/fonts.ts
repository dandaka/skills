import type { CustomFont, FontRef } from './types.ts';

/** Open-licence families bundled with the skill, each with Latin and Cyrillic. */
export interface BundledFont {
  family: string;
  fallback: string;
  weight: string;
  /** File name stems in `assets/fonts`; `-latin` and `-cyrillic` variants exist for each. */
  files: { stem: string; style: 'normal' | 'italic' }[];
  licence: string;
}

export const UNICODE_RANGE = {
  latin:
    'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  cyrillic: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
} as const;

export const BUNDLED: Record<string, BundledFont> = {
  inter: {
    family: 'Inter Variable',
    fallback: "'Helvetica Neue', Arial, sans-serif",
    weight: '100 900',
    files: [{ stem: 'inter', style: 'normal' }],
    licence: 'inter-OFL.txt',
  },
  onest: {
    family: 'Onest Variable',
    fallback: "'Helvetica Neue', Arial, sans-serif",
    weight: '100 900',
    files: [{ stem: 'onest', style: 'normal' }],
    licence: 'onest-OFL.txt',
  },
  'source-serif': {
    family: 'Source Serif 4 Variable',
    fallback: 'Georgia, serif',
    weight: '200 900',
    files: [
      { stem: 'source-serif-4', style: 'normal' },
      { stem: 'source-serif-4', style: 'italic' },
    ],
    licence: 'source-serif-4-OFL.txt',
  },
  unbounded: {
    family: 'Unbounded Variable',
    fallback: "'Arial Black', Arial, sans-serif",
    weight: '200 900',
    files: [{ stem: 'unbounded', style: 'normal' }],
    licence: 'unbounded-OFL.txt',
  },
  oswald: {
    family: 'Oswald Variable',
    fallback: "'Arial Narrow', Impact, sans-serif",
    weight: '200 700',
    files: [{ stem: 'oswald', style: 'normal' }],
    licence: 'oswald-OFL.txt',
  },
  'jetbrains-mono': {
    family: 'JetBrains Mono Variable',
    fallback: 'ui-monospace, Menlo, Consolas, monospace',
    weight: '100 800',
    files: [{ stem: 'jetbrains-mono', style: 'normal' }],
    licence: 'jetbrains-mono-OFL.txt',
  },
};

export interface FontFile {
  /** Where the file is read from: `bundled` files live in the skill, the rest in the content folder. */
  origin: 'bundled' | 'content';
  path: string;
  /** File name in `dist/fonts`. */
  name: string;
}

export interface ResolvedFont {
  /** The CSS `font-family` value with fallbacks. */
  stack: string;
  css: string;
  files: FontFile[];
}

function isCustom(ref: FontRef): ref is CustomFont {
  return typeof ref !== 'string';
}

export function isKnownFont(ref: FontRef): boolean {
  return isCustom(ref) || ref in BUNDLED;
}

/** `@font-face` rules and the files to copy for one family. URLs are relative to the page. */
export function resolveFont(ref: FontRef): ResolvedFont {
  if (isCustom(ref)) {
    const files = ref.files.map((f) => ({
      origin: 'content' as const,
      path: f.path,
      name: f.path.split('/').pop() as string,
    }));
    const css = ref.files
      .map(
        (f, i) =>
          `@font-face{font-family:'${ref.family}';font-style:${f.style ?? 'normal'};font-weight:${f.weight};font-display:swap;src:url(fonts/${files[i]?.name}) format('woff2');${f.unicodeRange ? `unicode-range:${f.unicodeRange};` : ''}}`,
      )
      .join('\n');
    return { stack: `'${ref.family}', ${ref.fallback}`, css, files };
  }
  const font = BUNDLED[ref];
  if (!font) throw new Error(`Unknown font "${ref}". Bundled: ${Object.keys(BUNDLED).join(', ')}`);
  const files: FontFile[] = [];
  const rules: string[] = [];
  for (const { stem, style } of font.files) {
    for (const subset of ['cyrillic', 'latin'] as const) {
      const name = `${stem}-${subset}-wght-${style}.woff2`;
      files.push({ origin: 'bundled', path: name, name });
      rules.push(
        `@font-face{font-family:'${font.family}';font-style:${style};font-weight:${font.weight};font-display:swap;src:url(fonts/${name}) format('woff2');unicode-range:${UNICODE_RANGE[subset]};}`,
      );
    }
  }
  return { stack: `'${font.family}', ${font.fallback}`, css: rules.join('\n'), files };
}
