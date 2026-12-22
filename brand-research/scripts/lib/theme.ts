import { mix, normalizeHex, textOn } from './color.ts';
import { type ResolvedFont, resolveFont } from './fonts.ts';
import type { FontRef, Research, ThemeColors } from './types.ts';

/** A quiet default: paper white, ink, a warm grey for tiles, a dark cover. A brand overrides any part. */
export const DEFAULT_COLORS: ThemeColors = {
  background: '#FFFFFF',
  foreground: '#141414',
  muted: '#66625C',
  surface: '#F3F1ED',
  accent: '#B8401C',
  cover: '#141414',
  coverText: '#F3F1ED',
};

export const DEFAULT_FONTS = { display: 'inter', text: 'inter', mono: 'jetbrains-mono' } as const;

export interface ResolvedTheme {
  colors: ThemeColors;
  /** A hairline between rows, derived from the text colour. */
  line: string;
  onAccent: string;
  fonts: { display: ResolvedFont; text: ResolvedFont; accent: ResolvedFont; mono: ResolvedFont };
  display: { weight: number; uppercase: boolean; tracking: number; leading: number };
  radius: number;
}

export function resolveTheme(content: Research): ResolvedTheme {
  const theme = content.theme ?? {};
  const colors = { ...DEFAULT_COLORS };
  for (const [key, value] of Object.entries(theme.colors ?? {})) {
    if (value) colors[key as keyof ThemeColors] = normalizeHex(value);
  }
  const text: FontRef = theme.fonts?.text ?? DEFAULT_FONTS.text;
  return {
    colors,
    line: mix(colors.background, colors.foreground, 0.16),
    onAccent: textOn(colors.accent),
    fonts: {
      display: resolveFont(theme.fonts?.display ?? DEFAULT_FONTS.display),
      text: resolveFont(text),
      accent: resolveFont(theme.fonts?.accent ?? text),
      mono: resolveFont(theme.fonts?.mono ?? DEFAULT_FONTS.mono),
    },
    display: {
      weight: theme.display?.weight ?? 600,
      uppercase: theme.display?.uppercase ?? false,
      tracking: theme.display?.tracking ?? -0.03,
      leading: theme.display?.leading ?? 0.9,
    },
    radius: theme.radius ?? 0,
  };
}
