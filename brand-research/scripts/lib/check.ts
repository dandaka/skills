/** Everything `validate` checks. Pure: file access goes through `Files`, so it is easy to test. */
import { contrast, hueName } from './color.ts';
import { numberedCollisions } from './maplayout.ts';
import { mapLayout, mapPoints, orbitLayout, orbitPoints } from './plot.ts';
import { isLocalImage, probeImages, probeProblems } from './probes.ts';
import { anchors } from './render.ts';
import { checkShape } from './schema.ts';
import { resolveTheme } from './theme.ts';
import type { Basis, Research, Section } from './types.ts';

export interface Issue {
  level: 'error' | 'warn';
  /** Where in the content, e.g. `sections[3].maps[0]`. */
  path: string;
  message: string;
}

export interface Files {
  exists(path: string): boolean;
  read(path: string): string;
}

/** Phrases that say nothing. Matched as written, case-insensitive, on word boundaries. */
export const FILLER: Record<'en' | 'ru', string[]> = {
  en: [
    'leverage',
    'seamless',
    'robust',
    'delve',
    'cutting-edge',
    'game-changer',
    'game changer',
    'unlock',
    'elevate',
    'holistic',
    'synergy',
    'in today’s',
    "in today's",
    'it is worth noting',
    "it's worth noting",
    'in conclusion',
    'plays a key role',
    'a wide range of',
    'not just',
    'stands out',
    'ever-evolving',
    'tapestry',
    'testament',
    'underscores',
    'crucial',
    'pivotal',
    'navigate the',
  ],
  ru: [
    'в современном мире',
    'стоит отметить',
    'важно отметить',
    'играет важную роль',
    'широкий спектр',
    'не просто',
    'является',
    'данный',
    'данная',
    'данное',
    'уникальн',
    'инновационн',
    'в заключение',
    'таким образом',
    'на сегодняшний день',
    'ключевую роль',
    'бесшовн',
  ],
};

const TOPIC_ONLY = /^[\p{L}\p{N}-]+(?:\s+(?:and|и|&)\s+[\p{L}\p{N}-]+)?$/u;

interface Text {
  path: string;
  value: string;
  /** Verbatim material from another brand, or copy of a probe: exempt from our writing rules. */
  foreign: boolean;
}

const SKIP_KEYS = new Set([
  'id',
  'url',
  'href',
  'image',
  'first',
  'logo',
  'full',
  'file',
  'hex',
  'color',
  'mark',
  'kind',
  'type',
  'group',
  'status',
  'basis',
  'lang',
  'date',
  'captured',
  'to',
  'role',
  'ratio',
  'direction',
  'specimen',
  'family',
  'fallback',
  'path',
  'weight',
  'unicodeRange',
  'version',
]);

const SKIP_TREES = new Set(['rules', 'theme', 'sources', 'images']);
const NAMES = new Set(['name', 'credit', 'agency', 'brand']);

/**
 * Every human-readable string of the content with its path. Brand names, quoted headlines, counted
 * words and probe copy are marked foreign: they are not our prose.
 */
export function collectTexts(node: unknown, path = '', foreign = false, verbatim = false, out: Text[] = []): Text[] {
  if (typeof node === 'string') {
    out.push({ path, value: node, foreign });
  } else if (Array.isArray(node)) {
    node.forEach((item, i) => {
      collectTexts(item, `${path}[${i}]`, foreign, verbatim, out);
    });
  } else if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    const quoting = verbatim || record.kind === 'quotes' || record.kind === 'words';
    for (const [key, value] of Object.entries(record)) {
      if (SKIP_TREES.has(key) || (SKIP_KEYS.has(key) && typeof value === 'string')) continue;
      const here = path ? `${path}.${key}` : key;
      const isForeign = foreign || key === 'probes' || NAMES.has(key) || (quoting && key === 'items');
      collectTexts(value, here, isForeign || (path === 'meta' && key === 'brand'), quoting, out);
    }
  }
  return out;
}

function wordRegex(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}`, 'iu');
}

/** Words of `forbidden` found in a text. */
export function findForbidden(value: string, forbidden: string[]): string[] {
  return forbidden.filter((word) => word.trim() && wordRegex(word.trim()).test(value));
}

const CYRILLIC = /[\u0400-\u04FF]/;
const LATIN_WORD = /[A-Za-z][A-Za-z'’-]+/g;

/** Latin words in a Russian text that are neither brand names nor allowed terms. */
export function strayLatin(value: string, allowed: Set<string>): string[] {
  return (value.match(LATIN_WORD) ?? []).filter((word) => word.length > 2 && !allowed.has(word.toLowerCase()));
}

function known(set: Set<string> | Map<string, unknown>, id: string, path: string, what: string, issues: Issue[]) {
  if (!set.has(id)) issues.push({ level: 'error', path, message: `unknown ${what} "${id}"` });
}

const FACT_BASIS: Basis[] = ['capture', 'css', 'source'];

export function checkContent(content: Research, files: Files): Issue[] {
  const shape = checkShape(content);
  const issues: Issue[] = shape.issues.map((i) => ({ level: 'error' as const, ...i }));
  // A broken shape makes every further check unreliable.
  if (issues.length) return issues;

  const error = (path: string, message: string) => issues.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warn', path, message });
  const { meta } = content;
  const brands = new Map(content.brands.map((b) => [b.id, b]));
  const sources = new Map(content.sources.map((s) => [s.id, s]));
  const refs = (ids: string[] | undefined, path: string) => {
    for (const id of ids ?? []) known(sources, id, path, 'source', issues);
  };
  const brandRef = (id: string, path: string) => known(brands, id, path, 'brand', issues);

  const duplicate = (list: string[], what: string) => {
    for (const id of new Set(list.filter((id, i) => list.indexOf(id) !== i))) error(what, `duplicate id "${id}"`);
  };
  duplicate(
    content.brands.map((b) => b.id),
    'brands',
  );
  duplicate(
    content.sources.map((s) => s.id),
    'sources',
  );
  duplicate(
    content.sections.map((s) => s.id),
    'sections',
  );

  for (const { path, at } of shape.images) {
    if (!files.exists(path)) error(at, `image not found: ${path}`);
  }
  if (meta.mark && !files.exists(meta.mark)) error('meta.mark', `file not found: ${meta.mark}`);

  content.brands.forEach((b, i) => {
    if (!b.self && !b.url) error(`brands[${i}]`, `${b.name} has no url: a brand in the field needs its public site`);
    if (!b.first && !b.self) warn(`brands[${i}]`, `${b.name} has no first screen: its tile on the wall will be empty`);
  });
  if (content.brands.filter((b) => b.self).length > 1) error('brands', 'only one brand can be `self`');

  // Theme contrast.
  const theme = resolveTheme(content);
  const c = theme.colors;
  const pairs: [string, string, string, number][] = [
    ['foreground on background', c.foreground, c.background, 7],
    ['muted on background', c.muted, c.background, 4.5],
    ['muted on surface', c.muted, c.surface, 4.5],
    ['foreground on surface', c.foreground, c.surface, 7],
    ['accent on background', c.accent, c.background, 4.5],
    ['cover text on cover (large type)', c.coverText, c.cover, 3],
  ];
  for (const [name, a, b, min] of pairs) {
    const ratio = contrast(a, b);
    if (ratio < min) error('theme.colors', `${name}: contrast ${ratio.toFixed(1)}:1, needs ${min}:1 (${a} on ${b})`);
  }

  const ids = anchors(content);
  const profiled = new Set<string>();
  let hasProfiles = false;

  content.sections.forEach((section: Section, si) => {
    const at = `sections[${si}]`;
    switch (section.type) {
      case 'intro': {
        const n = section.conclusions.length;
        if (n < 4 || n > 6) warn(`${at}.conclusions`, `has ${n} conclusions; four to six read best`);
        section.conclusions.forEach((item, i) => {
          if (!ids.has(item.to)) {
            error(
              `${at}.conclusions[${i}].to`,
              `"${item.to}" is not an anchor on the page; a conclusion must link to its evidence`,
            );
          }
          if (item.to === section.id) error(`${at}.conclusions[${i}].to`, 'links to the intro itself');
        });
        break;
      }
      case 'field': {
        for (const g of section.groups) {
          if (!content.brands.some((b) => b.group === g.group && !b.self)) {
            error(`${at}.groups`, `group "${g.group}" has no brands: remove it or add brands`);
          }
        }
        for (const b of content.brands) {
          if (!b.self && !section.groups.some((g) => g.group === b.group)) {
            warn(`${at}.groups`, `${b.name} is "${b.group}" but that group is not shown`);
          }
        }
        if (section.orbit) {
          const points = orbitPoints(content.brands);
          const { collisions } = orbitLayout(points, meta.brand, section.orbit.rings);
          for (const [a, b] of collisions) {
            error(`${at}.orbit`, `labels of ${a} and ${b} collide: set a different \`distance\` for one of them`);
          }
          for (const [a, b] of numberedCollisions(
            points.map((p) => ({ id: p.brand.id, label: '', x: p.xn ?? p.x, y: p.yn ?? p.y })),
          )) {
            error(
              `${at}.orbit`,
              `dots of ${a} and ${b} touch on a phone: set a different \`distance\` for one of them`,
            );
          }
        }
        break;
      }
      case 'maps':
        section.maps.forEach((map, mi) => {
          const here = `${at}.maps[${mi}]`;
          map.points.forEach((p, i) => {
            brandRef(p.brand, `${here}.points[${i}].brand`);
          });
          duplicate(
            map.points.map((p) => p.brand),
            `${here}.points`,
          );
          const points = mapPoints(map, brands);
          for (const [a, b] of mapLayout(map, points).collisions) {
            error(here, `labels of ${a} and ${b} collide on the map: move one of them by a few units`);
          }
          for (const [a, b] of numberedCollisions(points.map((p) => ({ id: p.brand.id, label: '', x: p.x, y: p.y })))) {
            error(here, `dots of ${a} and ${b} touch on a phone: move one of them by a few units`);
          }
          const t = map.target;
          if (t && (t.x + t.w > 100 || t.y + t.h > 100)) error(`${here}.target`, 'the target zone leaves the map');
          if (!/\d/.test(map.basis)) warn(`${here}.basis`, 'say what the placement is based on and on which date');
        });
        break;
      case 'colour':
        section.groups.forEach((g, gi) => {
          g.swatches.forEach((s, i) => {
            brandRef(s.brand, `${at}.groups[${gi}].swatches[${i}].brand`);
          });
          const hues = new Set(g.swatches.map((s) => hueName(s.hex)));
          hues.delete('neutral');
          if (g.status !== 'off-limits' && g.status !== 'neutral' && hues.size > 2) {
            warn(`${at}.groups[${gi}]`, `"${g.name}" mixes ${[...hues].join(', ')}: a row is one hue family`);
          }
          if (g.status === 'free' && g.swatches.length > 1) {
            warn(`${at}.groups[${gi}]`, `"${g.name}" is marked free but ${g.swatches.length} brands use it`);
          }
        });
        break;
      case 'findings':
        section.blocks.forEach((b, bi) => {
          const here = `${at}.blocks[${bi}]`;
          refs(b.sources, `${here}.sources`);
          if (!b.soWhat) warn(here, `"${b.title}" does not say what it means for ${meta.brand} (soWhat)`);
          if (!b.visual) warn(here, `"${b.title}" has no visual: show the evidence next to the claim`);
          if (TOPIC_ONLY.test(b.title.trim())) warn(`${here}.title`, `"${b.title}" is a topic, not a claim`);
          if (b.title.length > 90) warn(`${here}.title`, `title is ${b.title.length} characters; keep it under 90`);
          const v = b.visual;
          if (!v) return;
          if (v.kind === 'gallery') for (const item of v.items) if (item.brand) brandRef(item.brand, `${here}.visual`);
          if (v.kind === 'cards')
            for (const item of v.items) for (const id of item.brands ?? []) brandRef(id, `${here}.visual`);
          if (v.kind === 'words')
            for (const item of v.items) for (const id of item.brands) brandRef(id, `${here}.visual`);
          if (v.kind === 'type') for (const item of v.items) brandRef(item.brand, `${here}.visual`);
          if (v.kind === 'quotes') {
            v.groups.forEach((g, gi) => {
              g.items.forEach((q, qi) => {
                const where = `${here}.visual.groups[${gi}].items[${qi}]`;
                brandRef(q.brand, where);
                if (q.basis === 'source' && !q.source) error(where, 'a quote taken from a source needs `source`');
                if (q.source) refs([q.source], where);
                if (q.basis === 'capture' && !brands.get(q.brand)?.first) {
                  error(where, `quote is "from capture" but ${q.brand} has no captured first screen`);
                }
              });
            });
          }
        });
        break;
      case 'rebrands':
        section.items.forEach((r, i) => {
          const here = `${at}.items[${i}]`;
          brandRef(r.brand, `${here}.brand`);
          refs(r.sources, `${here}.sources`);
          if (!r.sources.length)
            error(here, `rebrand of ${r.brand} has no source: cite the announcement, the studio case or the press`);
          if (
            r.author.confirmed &&
            !r.sources.some((id) => ['studio', 'press', 'site'].includes(sources.get(id)?.kind ?? ''))
          ) {
            error(
              `${here}.author`,
              'authorship is marked confirmed without a studio, press or brand source: set confirmed to false or cite one',
            );
          }
        });
        break;
      case 'profiles':
        hasProfiles = true;
        duplicate(
          section.items.map((p) => p.brand),
          `${at}.items`,
        );
        section.items.forEach((p, i) => {
          const here = `${at}.items[${i}]`;
          brandRef(p.brand, `${here}.brand`);
          profiled.add(p.brand);
          refs(p.sources, `${here}.sources`);
          if (!p.sources.length) error(here, `profile of ${p.brand} has no sources`);
          if (FACT_BASIS.includes(p.type.basis) && p.type.basis === 'source' && !p.sources.length) {
            error(`${here}.type`, 'typeface "from source" needs a source');
          }
          if (p.screens.length < 2) warn(`${here}.screens`, `${p.brand} shows one screen; two or three tell more`);
        });
        break;
      case 'references':
        section.groups.forEach((g, gi) => {
          if (g.direction && !ids.has(`direction-${g.direction}`)) {
            error(`${at}.groups[${gi}].direction`, `unknown direction "${g.direction}"`);
          }
          g.items.forEach((item, i) => {
            if (!item.href) warn(`${at}.groups[${gi}].items[${i}]`, `"${item.credit}" has no link to the work`);
          });
        });
        break;
      case 'directions': {
        const recommended = section.items.filter((d) => d.recommended).length;
        if (recommended !== 1) error(`${at}.items`, `${recommended} directions are recommended; recommend exactly one`);
        if (section.items.length !== 3) warn(`${at}.items`, `${section.items.length} directions; three is the format`);
        duplicate(
          section.items.map((d) => d.id),
          `${at}.items`,
        );
        section.items.forEach((d, i) => {
          const here = `${at}.items[${i}]`;
          const pick = (role: string) => d.palette.find((p) => p.role === role)?.hex;
          const paper = pick('paper');
          const ink = pick('ink');
          if (!paper || !ink) {
            error(`${here}.palette`, 'needs a colour with role "paper" and one with role "ink"');
          } else {
            const ratio = contrast(paper, ink);
            if (ratio < 7) error(`${here}.palette`, `ink on paper: contrast ${ratio.toFixed(1)}:1, needs 7:1`);
            const accent = pick('accent');
            if (accent && Math.max(contrast(accent, ink), contrast(accent, paper)) < 3) {
              error(
                `${here}.palette`,
                `neither ink nor paper reads on the accent ${accent} (needs 3:1 for button text)`,
              );
            }
          }
          if (d.probes.length < 3)
            warn(`${here}.probes`, `direction ${d.letter} has ${d.probes.length} probes; show at least three`);
          for (const [pi, p] of d.probes.entries()) {
            const where = `${here}.probes[${pi}]`;
            if (p.kind !== 'custom') {
              if ('image' in p && p.image) {
                if (!isLocalImage(p.image))
                  error(`${where}.image`, 'a probe image is a raster file in the content folder');
                if (!p.credit) warn(where, 'a probe with a photo needs a credit (author and licence)');
              }
              continue;
            }
            if (!/^probes\/[\w./-]+\.html$/.test(p.file) || p.file.includes('..')) {
              error(where, 'a custom probe is an .html file in probes/');
              continue;
            }
            if (!files.exists(p.file)) {
              error(where, `probe not found: ${p.file}`);
              continue;
            }
            const markup = files.read(p.file);
            for (const problem of probeProblems(markup)) error(where, `${p.file} ${problem}`);
            const used = probeImages(markup);
            for (const path of used) if (!files.exists(path)) error(where, `${p.file}: image not found: ${path}`);
            if (used.length && !p.credit) warn(where, 'a probe with a photo needs a credit (author and licence)');
          }
        });
        break;
      }
      case 'brief':
      case 'decisions':
      case 'sources':
        break;
    }
  });

  if (hasProfiles) {
    for (const b of content.brands) {
      if (b.group === 'direct' && !b.self && !profiled.has(b.id))
        warn('sections', `direct competitor ${b.name} has no identity profile`);
    }
  }
  if (!content.sections.some((s) => s.type === 'sources'))
    warn('sections', 'no sources section: the reader cannot check the facts');

  // Words.
  const texts = collectTexts(content);
  const probeTexts: Text[] = [];
  for (const section of content.sections) {
    if (section.type !== 'directions') continue;
    for (const d of section.items) {
      for (const p of d.probes) {
        if (p.kind === 'custom' && files.exists(p.file))
          probeTexts.push({ path: p.file, value: files.read(p.file), foreign: true });
      }
    }
  }
  const forbidden = content.rules?.forbidden ?? [];
  if (forbidden.length) {
    const everything = [
      ...texts,
      ...probeTexts,
      ...shape.images.map((i) => ({ path: i.at, value: i.path, foreign: true })),
      ...content.sources.flatMap((s, i) => [
        { path: `sources[${i}].url`, value: s.url, foreign: true },
        { path: `sources[${i}].title`, value: s.title, foreign: true },
      ]),
      ...content.brands.map((b, i) => ({
        path: `brands[${i}]`,
        value: `${b.id} ${b.name} ${b.url ?? ''}`,
        foreign: true,
      })),
    ];
    for (const t of everything) {
      for (const word of findForbidden(t.value, forbidden))
        error(t.path, `forbidden word "${word}" must not appear in the output`);
    }
  }

  const allowed = new Set<string>();
  const allow = (value: string) => {
    for (const word of value.match(LATIN_WORD) ?? []) allowed.add(word.toLowerCase());
  };
  for (const b of content.brands) allow(b.name);
  allow(meta.brand);
  if (meta.agency) allow(meta.agency);
  for (const t of texts) if (t.foreign) allow(t.value);
  for (const word of content.rules?.allowLatin ?? []) allow(word);
  for (const word of ['hex', 'css', 'b2b', 'b2c', 'cta', 'ui', 'saas', 'api', 'url', 'pdf', 'svg', 'rgb', 'html'])
    allowed.add(word);

  for (const t of texts) {
    if (t.foreign) continue;
    if (meta.lang === 'ru') {
      const stray = strayLatin(t.value, allowed);
      if (stray.length >= 3 || (stray.length && !CYRILLIC.test(t.value) && t.value.split(/\s+/).length >= 3)) {
        warn(
          t.path,
          `English in a Russian text: ${stray.slice(0, 5).join(', ')} (translate, or add to rules.allowLatin)`,
        );
      }
    } else if (CYRILLIC.test(t.value)) {
      warn(t.path, 'Cyrillic in an English text: translate it, or quote it as a brand headline');
    }
    for (const phrase of FILLER[meta.lang]) {
      if (wordRegex(phrase).test(t.value)) warn(t.path, `filler "${phrase}": say the concrete thing instead`);
    }
    if (/\s—\s.*\s—\s/.test(t.value)) warn(t.path, 'two dashes in one text: split the sentence');
  }
  return issues;
}
