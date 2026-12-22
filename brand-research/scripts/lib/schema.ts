/**
 * The runtime shape of the content, mirroring `types.ts`. TypeScript checks `content.ts` in the editor;
 * this checks whatever was actually loaded (also `content.json`) and tells the author where it is wrong.
 */
import { isHex } from './color.ts';
import { isKnownFont } from './fonts.ts';
import type { FontRef } from './types.ts';

export interface ShapeIssue {
  path: string;
  message: string;
}

interface Context {
  issues: ShapeIssue[];
  /** Every image path met on the way, with where it was met. */
  images: { path: string; at: string }[];
}

type Spec = (value: unknown, path: string, ctx: Context) => void;

const fail = (ctx: Context, path: string, message: string) => ctx.issues.push({ path, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const str: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || v.trim() === '') fail(ctx, path, 'must be a non-empty text');
};
const bool: Spec = (v, path, ctx) => {
  if (typeof v !== 'boolean') fail(ctx, path, 'must be true or false');
};
const hex: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || !isHex(v))
    fail(ctx, path, `must be a HEX colour like #1A2B3C, got ${JSON.stringify(v)}`);
};
const image: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || v.trim() === '') return fail(ctx, path, 'must be an image path');
  if (/^(?:[a-z]+:)?\/\//i.test(v) || v.startsWith('/') || v.includes('..')) {
    return fail(ctx, path, 'must be a path inside the content folder, not a URL or an absolute path');
  }
  ctx.images.push({ path: v, at: path });
};
const url: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || !/^https?:\/\/\S+$/.test(v)) fail(ctx, path, 'must be an http(s) URL');
};
const isoDate: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}(-\d{2})?$/.test(v)) fail(ctx, path, 'must be a date like 2026-01-31');
};
const slug: Spec = (v, path, ctx) => {
  if (typeof v !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(v)) {
    fail(ctx, path, 'must be an id of lowercase latin letters, digits and dashes');
  }
};
const num =
  (min: number, max: number): Spec =>
  (v, path, ctx) => {
    if (typeof v !== 'number' || Number.isNaN(v) || v < min || v > max) {
      fail(ctx, path, `must be a number from ${min} to ${max}`);
    }
  };
const oneOf =
  (...values: string[]): Spec =>
  (v, path, ctx) => {
    if (typeof v !== 'string' || !values.includes(v)) fail(ctx, path, `must be one of: ${values.join(', ')}`);
  };
const opt =
  (spec: Spec): Spec =>
  (v, path, ctx) => {
    if (v !== undefined && v !== null) spec(v, path, ctx);
  };
const arr =
  (spec: Spec, min = 0, max = Number.POSITIVE_INFINITY): Spec =>
  (v, path, ctx) => {
    if (!Array.isArray(v)) return fail(ctx, path, 'must be a list');
    if (v.length < min) fail(ctx, path, `needs at least ${min} item${min === 1 ? '' : 's'}, has ${v.length}`);
    if (v.length > max) fail(ctx, path, `takes at most ${max} items, has ${v.length}`);
    v.forEach((item, i) => {
      spec(item, `${path}[${i}]`, ctx);
    });
  };
const tuple =
  (...specs: Spec[]): Spec =>
  (v, path, ctx) => {
    if (!Array.isArray(v) || v.length !== specs.length) return fail(ctx, path, `must be a list of ${specs.length}`);
    specs.forEach((spec, i) => {
      spec(v[i], `${path}[${i}]`, ctx);
    });
  };
const obj =
  (fields: Record<string, Spec>): Spec =>
  (v, path, ctx) => {
    if (!isRecord(v)) return fail(ctx, path, 'must be an object');
    for (const [key, spec] of Object.entries(fields)) spec(v[key], path ? `${path}.${key}` : key, ctx);
    for (const key of Object.keys(v)) {
      if (!(key in fields)) fail(ctx, path ? `${path}.${key}` : key, 'is not a known field (typo?)');
    }
  };
const union =
  (key: string, variants: Record<string, Record<string, Spec>>): Spec =>
  (v, path, ctx) => {
    if (!isRecord(v)) return fail(ctx, path, 'must be an object');
    const tag = v[key];
    const fields = typeof tag === 'string' ? variants[tag] : undefined;
    if (!fields) return fail(ctx, `${path}.${key}`, `must be one of: ${Object.keys(variants).join(', ')}`);
    obj({ [key]: str, ...fields })(v, path, ctx);
  };

const font: Spec = (v, path, ctx) => {
  if (typeof v === 'string') {
    if (!isKnownFont(v as FontRef)) fail(ctx, path, `is not a bundled font: ${v}`);
    return;
  }
  obj({
    family: str,
    fallback: str,
    files: arr(obj({ path: str, weight: str, style: opt(oneOf('normal', 'italic')), unicodeRange: opt(str) }), 1),
  })(v, path, ctx);
};

const BASIS = oneOf('capture', 'css', 'source', 'estimate', 'judgement', 'unconfirmed');
const GROUP = oneOf('direct', 'adjacent', 'far');
const ids = arr(str);
const base = { id: slug, nav: str, title: str, text: opt(str) };
const axis = obj({ low: str, high: str });

const visual = union('kind', {
  gallery: {
    columns: opt(num(2, 4)),
    ratio: opt(str),
    items: arr(obj({ image, caption: opt(str), brand: opt(str), credit: opt(str), href: opt(url) }), 1),
  },
  cards: { items: arr(obj({ title: str, text: str, brands: opt(ids) }), 1) },
  quotes: {
    groups: arr(
      obj({
        title: str,
        text: opt(str),
        items: arr(
          obj({ brand: str, text: str, lang: opt(str), basis: oneOf('capture', 'source'), source: opt(str) }),
          1,
        ),
      }),
      1,
    ),
  },
  words: { items: arr(obj({ word: str, brands: arr(str, 1) }), 1), left: opt(ids) },
  type: { items: arr(obj({ brand: str, family: str, style: str, specimen: opt(image), basis: BASIS }), 1) },
  table: { columns: arr(str, 2), rows: arr(arr(str, 2), 1) },
});

const block = obj({
  id: opt(slug),
  title: str,
  text: opt(str),
  visual: opt(visual),
  soWhat: opt(str),
  note: opt(str),
  sources: opt(ids),
});

const probeBase = { title: str, note: opt(str), wide: opt(bool) };
const probePhoto = { image: opt(image), credit: opt(str) };
const probe = union('kind', {
  hero: { ...probeBase, ...probePhoto, brand: str, nav: opt(ids), headline: str, text: str, cta: str },
  document: {
    ...probeBase,
    brand: str,
    label: str,
    number: str,
    rows: arr(tuple(str, str), 1),
    total: tuple(str, str),
    stamp: opt(str),
  },
  message: { ...probeBase, ...probePhoto, brand: str, headline: str, lines: arr(str, 1), signature: str },
  sign: { ...probeBase, brand: str, line: str, detail: opt(str) },
  social: { ...probeBase, ...probePhoto, brand: str, headline: str, tag: opt(str) },
  custom: { ...probeBase, credit: opt(str), file: str, ratio: opt(str), ratioNarrow: opt(str) },
});

const section = union('type', {
  intro: {
    id: slug,
    nav: str,
    text: opt(str),
    thesis: str,
    conclusions: arr(obj({ title: str, text: str, to: str }), 1),
  },
  brief: {
    ...base,
    facts: arr(obj({ label: str, text: str }), 1),
    character: opt(ids),
    offLimits: opt(ids),
    source: opt(str),
  },
  field: {
    ...base,
    groups: arr(obj({ group: GROUP, title: str, text: str }), 1),
    orbit: opt(obj({ title: str, text: str, rings: tuple(str, str, str) })),
    note: opt(str),
  },
  maps: {
    ...base,
    maps: arr(
      obj({
        id: slug,
        title: str,
        x: axis,
        y: axis,
        points: arr(obj({ brand: str, x: num(0, 100), y: num(0, 100) }), 2),
        target: opt(obj({ x: num(0, 100), y: num(0, 100), w: num(1, 100), h: num(1, 100), label: str })),
        reading: arr(obj({ title: str, text: str }), 1),
        basis: str,
      }),
      1,
      3,
    ),
  },
  colour: {
    ...base,
    groups: arr(
      obj({
        name: str,
        status: oneOf('crowded', 'taken', 'free', 'neutral', 'off-limits'),
        note: opt(str),
        swatches: arr(obj({ brand: str, hex })),
      }),
      1,
    ),
    free: arr(obj({ name: str, hex, why: str, risk: str }), 1),
    basis: str,
    soWhat: str,
  },
  findings: { ...base, blocks: arr(block, 1) },
  rebrands: {
    ...base,
    items: arr(
      obj({
        brand: str,
        when: str,
        author: obj({ name: str, confirmed: bool }),
        idea: str,
        takeaway: str,
        images: opt(arr(image)),
        sources: ids,
      }),
      1,
    ),
    note: opt(str),
  },
  profiles: {
    ...base,
    items: arr(
      obj({
        brand: str,
        kind: str,
        logo: opt(image),
        logoGround: opt(oneOf('light', 'dark')),
        palette: arr(obj({ hex, role: str, basis: BASIS }), 2, 6),
        type: obj({ family: str, style: str, specimen: opt(image), basis: BASIS }),
        imageStyle: str,
        device: str,
        screens: arr(obj({ image, caption: str, full: opt(image) }), 1, 5),
        promise: str,
        tone: str,
        take: str,
        avoid: str,
        forUs: str,
        sources: ids,
      }),
      1,
    ),
  },
  references: {
    ...base,
    groups: arr(
      obj({
        title: str,
        direction: opt(str),
        take: str,
        avoid: opt(str),
        items: arr(obj({ image, credit: str, note: str, href: opt(url) }), 1),
      }),
      1,
    ),
  },
  directions: {
    ...base,
    items: arr(
      obj({
        id: slug,
        letter: str,
        name: str,
        idea: str,
        principle: str,
        why: str,
        risk: str,
        test: str,
        recommended: opt(bool),
        palette: arr(obj({ name: str, hex, role: oneOf('paper', 'ink', 'accent', 'support') }), 2, 6),
        type: obj({ display: font, text: font, note: str, weight: opt(num(100, 900)), uppercase: opt(bool) }),
        probes: arr(probe, 1),
      }),
      1,
    ),
  },
  decisions: {
    ...base,
    items: arr(obj({ question: str, why: str, options: opt(ids), owner: opt(str) }), 1),
  },
  sources: { ...base, method: arr(obj({ title: str, text: str }), 1), limits: arr(str, 1) },
});

const research = obj({
  meta: obj({
    brand: str,
    title: str,
    description: str,
    lang: oneOf('en', 'ru'),
    date: isoDate,
    version: str,
    captured: isoDate,
    agency: opt(str),
    url: opt(url),
    mark: opt(str),
  }),
  theme: opt(
    obj({
      colors: opt(
        obj({
          background: opt(hex),
          foreground: opt(hex),
          muted: opt(hex),
          surface: opt(hex),
          accent: opt(hex),
          cover: opt(hex),
          coverText: opt(hex),
        }),
      ),
      fonts: opt(obj({ display: opt(font), text: opt(font), accent: opt(font), mono: opt(font) })),
      display: opt(
        obj({
          weight: opt(num(100, 1000)),
          uppercase: opt(bool),
          tracking: opt(num(-0.2, 0.5)),
          leading: opt(num(0.7, 1.4)),
        }),
      ),
      radius: opt(num(0, 40)),
    }),
  ),
  rules: opt(obj({ forbidden: opt(ids), allowLatin: opt(ids) })),
  sources: arr(
    obj({
      id: slug,
      title: str,
      url,
      date: opt(isoDate),
      kind: opt(oneOf('site', 'press', 'studio', 'registry', 'social', 'other')),
    }),
  ),
  brands: arr(
    obj({
      id: slug,
      name: str,
      url: opt(url),
      color: hex,
      group: GROUP,
      why: str,
      first: opt(image),
      distance: opt(num(0, 1)),
      anti: opt(bool),
      self: opt(bool),
    }),
    1,
  ),
  sections: arr(section, 1),
});

/** Checks the shape of loaded content. Also lists every image path it refers to. */
export function checkShape(content: unknown): { issues: ShapeIssue[]; images: Context['images'] } {
  const ctx: Context = { issues: [], images: [] };
  research(content, '', ctx);
  return ctx;
}
