/**
 * The content of one research site. A project keeps it in `content.ts` (default export) or
 * `content.json`. Image paths are relative to the content folder. Every text is plain text:
 * a line break in a string becomes a line break on the page.
 */

export type Lang = 'en' | 'ru';

/** Where a fact comes from. `judgement` is our opinion, `unconfirmed` is a fact we could not verify. */
export type Basis = 'capture' | 'css' | 'source' | 'estimate' | 'judgement' | 'unconfirmed';

export interface Research {
  meta: Meta;
  theme?: Theme;
  rules?: Rules;
  /** Everything a factual claim may point at. Sections refer to a source by `id`. */
  sources: Source[];
  /** The registry of brands in the field. Sections refer to a brand by `id`. */
  brands: Brand[];
  /** Rendered in this order. Every section is optional. */
  sections: Section[];
}

export interface Meta {
  /** Our brand, the one the research is for. */
  brand: string;
  /** Cover line above the brand name, e.g. "Market and competitor research". */
  title: string;
  /** Share text and meta description, one sentence. */
  description: string;
  lang: Lang;
  /** ISO date of this version, e.g. 2026-01-31. */
  date: string;
  version: string;
  /** ISO date the sites were captured on. Shown in sources and under every map. */
  captured: string;
  /** Who made it, shown in the sidebar. */
  agency?: string;
  /** Absolute URL the site will be published at; makes the share image URL absolute. */
  url?: string;
  /** SVG file of a small mark for the sidebar. Without it the first letter of the brand is used. */
  mark?: string;
}

export interface Rules {
  /** Words that must never appear in the published output, e.g. a brand name under NDA. Case-insensitive. */
  forbidden?: string[];
  /** Latin words that are fine in a Russian text beyond brand names, e.g. product terms. */
  allowLatin?: string[];
}

/** A bundled family id (see `fonts.ts`) or a font the content brings itself. */
export type FontRef = string | CustomFont;

export interface CustomFont {
  family: string;
  /** Generic fallback: sans-serif, serif or monospace. */
  fallback: string;
  files: { path: string; weight: string; style?: 'normal' | 'italic'; unicodeRange?: string }[];
}

export interface Theme {
  colors?: Partial<ThemeColors>;
  fonts?: { display?: FontRef; text?: FontRef; accent?: FontRef; mono?: FontRef };
  /** The cover name and section titles. */
  display?: { weight?: number; uppercase?: boolean; tracking?: number; leading?: number };
  /** Corner radius of tiles in px. 0 by default. */
  radius?: number;
}

export interface ThemeColors {
  background: string;
  foreground: string;
  /** Secondary text. Must still read on the background. */
  muted: string;
  /** Tiles and stages. */
  surface: string;
  /** Links, labels of "so what", the target zone on maps. */
  accent: string;
  cover: string;
  coverText: string;
}

export interface Source {
  id: string;
  title: string;
  url: string;
  /** ISO date of publication or of our visit. */
  date?: string;
  kind?: 'site' | 'press' | 'studio' | 'registry' | 'social' | 'other';
}

export interface Brand {
  id: string;
  name: string;
  url?: string;
  /** The brand's own key colour: the dot on maps and in the orbit. */
  color: string;
  group: 'direct' | 'adjacent' | 'far';
  /** Why it is in the field, one line. */
  why: string;
  /** First screen of its site. */
  first?: string;
  /** Distance in the orbit, 0 (same task, same audience) to 1. Defaults by group. */
  distance?: number;
  /** The brand we must not resemble (e.g. the client's other product). Drawn with a dashed outline. */
  anti?: boolean;
  /** Our own brand, when it already has a site. */
  self?: boolean;
}

interface SectionBase {
  /** Anchor and stable id. Lowercase latin, digits and dashes. */
  id: string;
  /** Short name for the sidebar. */
  nav: string;
  /** The opener: a claim when the section has one. */
  title: string;
  /** One or two sentences under the opener. */
  text?: string;
}

export type Section =
  | IntroSection
  | BriefSection
  | FieldSection
  | MapsSection
  | ColourSection
  | FindingsSection
  | RebrandsSection
  | ProfilesSection
  | ReferencesSection
  | DirectionsSection
  | DecisionsSection
  | SourcesSection;

/** The cover, the thesis and the conclusions. Not numbered. */
export interface IntroSection extends Omit<SectionBase, 'title'> {
  type: 'intro';
  /** The main thesis: one or two sentences in large type. */
  thesis: string;
  /** Four to six. Each links to its evidence. */
  conclusions: { title: string; text: string; to: string }[];
}

export interface BriefSection extends SectionBase {
  type: 'brief';
  /** What it is, for whom, the task: label left, text right. */
  facts: { label: string; text: string }[];
  character?: string[];
  offLimits?: string[];
  source?: string;
}

export interface FieldSection extends SectionBase {
  type: 'field';
  /** Notes for each group that is shown. */
  groups: { group: Brand['group']; title: string; text: string }[];
  /** The proximity orbit. */
  orbit?: { title: string; text: string; rings: [string, string, string] };
  note?: string;
}

export interface Axis {
  /** Low end (left or bottom) and high end (right or top). */
  low: string;
  high: string;
}

export interface PositionMap {
  id: string;
  /** A claim. */
  title: string;
  x: Axis;
  y: Axis;
  /** Coordinates from 0 to 100. y grows upward. */
  points: { brand: string; x: number; y: number }[];
  /** The zone our brand aims at. */
  target?: { x: number; y: number; w: number; h: number; label: string };
  /** What the map says, three or four short readings. The last one is our place. */
  reading: { title: string; text: string }[];
  /** How the placement was made, e.g. "Expert placement by first screens on 12.01.2026". */
  basis: string;
}

export interface MapsSection extends SectionBase {
  type: 'maps';
  maps: PositionMap[];
}

export interface ColourSection extends SectionBase {
  type: 'colour';
  /** One row per hue. */
  groups: {
    name: string;
    status: 'crowded' | 'taken' | 'free' | 'neutral' | 'off-limits';
    note?: string;
    swatches: { brand: string; hex: string }[];
  }[];
  /** Colours nobody owns, each with its risk. */
  free: { name: string; hex: string; why: string; risk: string }[];
  /** How the colours were taken. */
  basis: string;
  soWhat: string;
}

/** Any section built of blocks: type and form, language, clichés, social presence. */
export interface FindingsSection extends SectionBase {
  type: 'findings';
  blocks: Block[];
}

export interface Block {
  id?: string;
  /** A claim, not a topic: "Half the field sets headlines in a serif", not "Typography". */
  title: string;
  text?: string;
  visual?: Visual;
  /** What it means for our brand. */
  soWhat?: string;
  /** Honest limits: how it was measured, what is approximate. */
  note?: string;
  sources?: string[];
}

export type Visual =
  | { kind: 'gallery'; columns?: 2 | 3 | 4; ratio?: string; items: GalleryItem[] }
  | { kind: 'cards'; items: { title: string; text: string; brands?: string[] }[] }
  | { kind: 'quotes'; groups: { title: string; text?: string; items: Quote[] }[] }
  | { kind: 'words'; items: { word: string; brands: string[] }[]; left?: string[] }
  | { kind: 'type'; items: TypeUse[] }
  | { kind: 'table'; columns: string[]; rows: string[][] };

export interface GalleryItem {
  image: string;
  caption?: string;
  brand?: string;
  credit?: string;
  href?: string;
}

/** A headline quoted verbatim from a capture or a source. Never paraphrase. */
export interface Quote {
  brand: string;
  text: string;
  /** Language of the quote when it differs from the site language. */
  lang?: string;
  basis: 'capture' | 'source';
  source?: string;
}

export interface TypeUse {
  brand: string;
  /** Family name as the site's CSS or the studio states it. */
  family: string;
  /** Grotesque, geometric sans, serif, slab, mono, script and so on. */
  style: string;
  /** A crop of the brand's own headline. */
  specimen?: string;
  basis: Basis;
}

export interface RebrandsSection extends SectionBase {
  type: 'rebrands';
  items: Rebrand[];
  note?: string;
}

export interface Rebrand {
  brand: string;
  /** As precise as the source allows: "October 2025", "2024". */
  when: string;
  /** Studio or "in-house". `confirmed` only with a source where the studio or the client says so. */
  author: { name: string; confirmed: boolean };
  idea: string;
  takeaway: string;
  images?: string[];
  sources: string[];
}

export interface ProfilesSection extends SectionBase {
  type: 'profiles';
  items: Profile[];
}

export interface Profile {
  brand: string;
  /** One line under the name: what kind of player it is. */
  kind: string;
  logo?: string;
  /** Tile behind the logo. `dark` for a white or very light logo; light by default. */
  logoGround?: 'light' | 'dark';
  palette: { hex: string; role: string; basis: Basis }[];
  type: { family: string; style: string; specimen?: string; basis: Basis };
  imageStyle: string;
  device: string;
  /** The first one is shown large. */
  screens: { image: string; caption: string; full?: string }[];
  promise: string;
  tone: string;
  take: string;
  avoid: string;
  forUs: string;
  sources: string[];
}

export interface ReferencesSection extends SectionBase {
  type: 'references';
  groups: {
    title: string;
    /** Id of the direction it feeds. */
    direction?: string;
    take: string;
    avoid?: string;
    items: { image: string; credit: string; note: string; href?: string }[];
  }[];
}

export interface DirectionsSection extends SectionBase {
  type: 'directions';
  items: Direction[];
}

export interface Direction {
  id: string;
  /** A, B, C. */
  letter: string;
  name: string;
  /** One sentence the founder can repeat. */
  idea: string;
  principle: string;
  /** Why it wins, against the evidence above. */
  why: string;
  risk: string;
  /** How to test it cheaply. */
  test: string;
  recommended?: boolean;
  /** `paper` and `ink` are the probe background and text. One or two accents follow. */
  palette: { name: string; hex: string; role: 'paper' | 'ink' | 'accent' | 'support' }[];
  type: { display: FontRef; text: FontRef; note: string; weight?: number; uppercase?: boolean };
  probes: Probe[];
}

interface ProbeBase {
  /** What the probe shows, e.g. "First screen". */
  title: string;
  /** What to look at. */
  note?: string;
  /** Wide probes take the full width, the others pair up. */
  wide?: boolean;
}

/** A local photo for a built-in probe. Only openly licensed or client-owned pictures. */
interface ProbePhoto {
  /** Raster image in the content folder, e.g. `images/field.webp`. It fills the probe's picture area. */
  image?: string;
  /** Author and licence, shown under the probe: "Photo: A. Name, Unsplash licence". */
  credit?: string;
}

export type Probe =
  | (ProbeBase &
      ProbePhoto & { kind: 'hero'; brand: string; nav?: string[]; headline: string; text: string; cta: string })
  | (ProbeBase & {
      kind: 'document';
      brand: string;
      label: string;
      number: string;
      rows: [string, string][];
      total: [string, string];
      stamp?: string;
    })
  | (ProbeBase & ProbePhoto & { kind: 'message'; brand: string; headline: string; lines: string[]; signature: string })
  | (ProbeBase & { kind: 'sign'; brand: string; line: string; detail?: string })
  | (ProbeBase & ProbePhoto & { kind: 'social'; brand: string; headline: string; tag?: string })
  /** Bespoke markup from `probes/`: an HTML fragment with its own `<style>`. */
  | (ProbeBase & {
      kind: 'custom';
      file: string;
      /** Credit for the photos the markup uses (`<img src="images/x.webp">`, `url(images/x.webp)`). */
      credit?: string;
      /** Frame ratio, `4 / 3` by default. */
      ratio?: string;
      /** Frame ratio on a phone, when the markup has a narrow layout (`@container (max-width: 480px)`). */
      ratioNarrow?: string;
    });

export interface DecisionsSection extends SectionBase {
  type: 'decisions';
  items: { question: string; why: string; options?: string[]; owner?: string }[];
}

export interface SourcesSection extends SectionBase {
  type: 'sources';
  method: { title: string; text: string }[];
  limits: string[];
}
