/** Turns the content into one HTML page. No file access here: the caller supplies `Assets`. */
import { textOn } from './color.ts';
import { esc, formatDate, host, join, pad, style, text } from './html.ts';
import { fill, plural, strings } from './i18n.ts';
import { mapPoints, orbitPoints, renderMap, renderOrbit } from './plot.ts';
import { probeVars, renderProbe } from './probes.ts';
import { type ResolvedTheme, resolveTheme } from './theme.ts';
import type {
  Basis,
  Block,
  Brand,
  BriefSection,
  ColourSection,
  DecisionsSection,
  Direction,
  DirectionsSection,
  FieldSection,
  FindingsSection,
  IntroSection,
  MapsSection,
  Profile,
  ProfilesSection,
  RebrandsSection,
  ReferencesSection,
  Research,
  Section,
  Source,
  SourcesSection,
  Visual,
} from './types.ts';

/** What the page needs from the file system. */
export interface Assets {
  /** Registers an image for copying and returns its URL relative to the page, or undefined when missing. */
  image(path: string): string | undefined;
  /** The same image at 720 px wide, when the content folder has one. */
  small(path: string): string | undefined;
  /** The markup of a bespoke probe. */
  probe(file: string): string;
  /** Inline SVG of the sidebar mark. */
  mark?: string;
  css: string;
  js: string;
  /** Whether `share.jpg` exists beside the page. */
  share: boolean;
}

interface Ctx {
  content: Research;
  theme: ResolvedTheme;
  t: ReturnType<typeof strings>;
  brands: Map<string, Brand>;
  sources: Map<string, Source>;
  assets: Assets;
  /** Numbers of the numbered sections, by id. */
  numbers: Map<string, number>;
}

/** Every id a conclusion may link to. */
export function anchors(content: Research): Set<string> {
  const ids = new Set<string>();
  for (const section of content.sections) {
    ids.add(section.id);
    if (section.type === 'findings') for (const [i, b] of section.blocks.entries()) ids.add(blockId(section.id, b, i));
    if (section.type === 'maps') for (const map of section.maps) ids.add(map.id);
    if (section.type === 'profiles') for (const p of section.items) ids.add(`profile-${p.brand}`);
    if (section.type === 'directions') for (const d of section.items) ids.add(`direction-${d.id}`);
  }
  return ids;
}

function blockId(sectionId: string, block: Block, index: number): string {
  return block.id ?? `${sectionId}-${index + 1}`;
}

const SIZES = {
  wall: '(min-width: 64rem) 28vw, (min-width: 40rem) 46vw, 92vw',
  half: '(min-width: 64rem) 40vw, 92vw',
  large: '(min-width: 64rem) 54vw, 92vw',
};

function img(ctx: Ctx, path: string, alt: string, sizes: string, eager = false): string {
  const src = ctx.assets.image(path);
  if (!src) return `<span class="img-missing">${esc(path)}</span>`;
  const small = ctx.assets.small(path);
  const srcset = small ? ` srcset="${esc(small)} 720w, ${esc(src)} 1440w" sizes="${esc(sizes)}"` : '';
  return `<img src="${esc(src)}"${srcset} alt="${esc(alt)}" ${eager ? '' : 'loading="lazy" '}decoding="async">`;
}

/** A framed image that opens at full size. */
function shot(ctx: Ctx, path: string, alt: string, sizes: string, opts: { full?: string; ratio?: string } = {}) {
  const target = ctx.assets.image(opts.full ?? path);
  const frame = `<span class="shot"${style({ 'aspect-ratio': opts.ratio })}>${img(ctx, path, alt, sizes)}</span>`;
  return target ? `<a href="${esc(target)}" target="_blank" rel="noopener" class="shot-link">${frame}</a>` : frame;
}

function ext(url: string, label: string, cls = ''): string {
  return `<a href="${esc(url)}" target="_blank" rel="noopener nofollow"${cls ? ` class="${cls}"` : ''}>${esc(label)}<span aria-hidden="true"> ↗</span></a>`;
}

function sourceLinks(ctx: Ctx, ids: string[] | undefined): string {
  const links = (ids ?? []).flatMap((id) => {
    const source = ctx.sources.get(id);
    return source ? [ext(source.url, source.title)] : [];
  });
  return links.length ? `<p class="srcs code"><span>${esc(ctx.t.sources)}</span>${links.join('')}</p>` : '';
}

function basisTag(ctx: Ctx, basis: Basis): string {
  return `<span class="tag tag-${basis}">${esc(ctx.t.basis[basis])}</span>`;
}

function brandName(ctx: Ctx, id: string): string {
  return ctx.brands.get(id)?.name ?? id;
}

function dot(ctx: Ctx, id: string): string {
  const brand = ctx.brands.get(id);
  return `<i class="dot"${style({ '--c': brand?.color })}></i>`;
}

function soWhat(ctx: Ctx, value: string | undefined): string {
  if (!value) return '';
  return `<div class="so"><p class="label">${esc(fill(ctx.t.forBrand, { brand: ctx.content.meta.brand }))}</p><p>${text(value)}</p></div>`;
}

function swatch(ctx: Ctx, hex: string, label: string, extra = ''): string {
  const value = hex.toUpperCase();
  return `<button type="button" class="sw" data-copy="${esc(value)}" title="${esc(ctx.t.copyHex)}"${style({
    '--c': value,
    '--on': textOn(value),
  })}><i></i><span class="sw-name">${esc(label)}</span><span class="code" data-copy-label>${esc(value)}</span>${extra}</button>`;
}

/** A sheet opened by a 1px line: claim on the left, text on the right, then the visual at full width. */
function blockShell(id: string, title: string, aside: string, body: string): string {
  return `<div class="block" id="${esc(id)}"><header class="block-head"><h3 class="title-s">${text(title)}</h3><div class="block-aside">${aside}</div></header>${body}</div>`;
}

function opener(ctx: Ctx, section: Exclude<Section, IntroSection>): string {
  const number = pad(ctx.numbers.get(section.id) ?? 0);
  return `<header class="opener"><h2 id="${esc(section.id)}-title" class="title-l"><span class="num">${number}.</span> ${text(section.title)}</h2>${
    section.text ? `<p class="lead opener-text">${text(section.text)}</p>` : ''
  }</header>`;
}

function intro(ctx: Ctx, section: IntroSection): string {
  const { meta } = ctx.content;
  const size = Math.max(4, [...meta.brand].length) * 0.62;
  const navOf = new Map<string, string>();
  for (const s of ctx.content.sections) navOf.set(s.id, s.nav);
  const owner = (to: string) => {
    for (const s of ctx.content.sections) {
      if (s.id === to) return s.nav;
      if (s.type === 'findings' && s.blocks.some((b, i) => blockId(s.id, b, i) === to)) return s.nav;
      if (s.type === 'maps' && s.maps.some((m) => m.id === to)) return s.nav;
      if (s.type === 'profiles' && to.startsWith('profile-')) return brandName(ctx, to.slice(8));
      if (s.type === 'directions' && s.items.some((d) => `direction-${d.id}` === to)) return s.nav;
    }
    return ctx.t.evidence;
  };
  const conclusions = section.conclusions
    .map(
      (c, i) =>
        `<li><span class="code">${pad(i + 1)}</span><h3 class="title-s">${text(c.title)}</h3><div><p>${text(c.text)}</p><a class="more code" href="#${esc(c.to)}">${esc(ctx.t.evidence)}: ${esc(owner(c.to))}<span aria-hidden="true"> →</span></a></div></li>`,
    )
    .join('');
  return `<section id="${esc(section.id)}" data-section aria-label="${esc(section.nav)}">
<div class="cover"><p class="cover-title">${text(meta.title)}</p><h1 class="cover-name"${style({ '--chars': size.toFixed(2) })}>${esc(meta.brand)}</h1></div>
<div class="wrap"><div class="opener opener-intro"><p class="lead thesis">${text(section.thesis)}</p>${
    section.text ? `<p class="body-l opener-text">${text(section.text)}</p>` : ''
  }</div>
<ol class="conclusions">${conclusions}</ol></div></section>`;
}

function brief(ctx: Ctx, section: BriefSection): string {
  const facts = section.facts
    .map(
      (f) => `<div class="row"><dt class="title-s">${text(f.label)}</dt><dd class="body-l">${text(f.text)}</dd></div>`,
    )
    .join('');
  const list = (label: string, items: string[] | undefined, cls: string) =>
    items?.length
      ? `<div class="row"><dt class="title-s">${esc(label)}</dt><dd><ul class="chips ${cls}">${items.map((i) => `<li>${text(i)}</li>`).join('')}</ul></dd></div>`
      : '';
  return `${opener(ctx, section)}<dl class="rows">${facts}${list(ctx.t.character, section.character, '')}${list(
    ctx.t.offLimits,
    section.offLimits,
    'chips-no',
  )}</dl>${section.source ? `<p class="note code">${text(section.source)}</p>` : ''}`;
}

function field(ctx: Ctx, section: FieldSection): string {
  const all = ctx.content.brands.filter((b) => !b.self);
  const groups = section.groups
    .map((g) => {
      const members = all.filter((b) => b.group === g.group);
      const tiles = members
        .map(
          (b) =>
            `<li class="tile${b.anti ? ' tile-anti' : ''}">${
              b.first ? shot(ctx, b.first, b.name, SIZES.wall) : '<span class="shot shot-empty"></span>'
            }<div class="tile-meta"><b>${dot(ctx, b.id)}${esc(b.name)}</b>${
              b.url ? ext(b.url, host(b.url), 'code') : ''
            }</div><p>${b.anti ? `<span class="tag tag-anti">${esc(ctx.t.antiReference)}</span> ` : ''}${text(b.why)}</p></li>`,
        )
        .join('');
      const aside = `<p class="body-l">${text(g.text)}</p><p class="code count">${esc(plural(members.length, ctx.t.brands, ctx.content.meta.lang))}</p>`;
      return blockShell(`${section.id}-${g.group}`, g.title, aside, `<ul class="wall">${tiles}</ul>`);
    })
    .join('');
  const orbit = section.orbit
    ? `<div class="block block-split" id="${esc(section.id)}-orbit"><div class="split-text"><h3 class="title-s">${text(section.orbit.title)}</h3><p class="body-l">${text(section.orbit.text)}</p></div>${renderOrbit(
        orbitPoints(ctx.content.brands),
        ctx.content.meta.brand,
        section.orbit.rings,
      )}</div>`
    : '';
  return `${opener(ctx, section)}${orbit}${groups}${section.note ? `<p class="note code">${text(section.note)}</p>` : ''}`;
}

function maps(ctx: Ctx, section: MapsSection): string {
  const body = section.maps
    .map((map) => {
      const reading = map.reading
        .map((r, i, list) => {
          const last = i === list.length - 1 && map.target;
          return `<div class="reading${last ? ' reading-us' : ''}"><h4>${text(r.title)}</h4><p>${text(r.text)}</p></div>`;
        })
        .join('');
      return `<div class="block block-split" id="${esc(map.id)}"><div class="split-text"><h3 class="title-s">${text(map.title)}</h3>${reading}<p class="note code">${text(map.basis)}</p></div>${renderMap(map, mapPoints(map, ctx.brands))}</div>`;
    })
    .join('');
  return `${opener(ctx, section)}${body}`;
}

function colour(ctx: Ctx, section: ColourSection): string {
  const rows = section.groups
    .map(
      (g) =>
        `<div class="hue hue-${g.status}"><div class="hue-head"><h4>${text(g.name)}</h4><span class="tag tag-${g.status}">${esc(ctx.t.status[g.status])}</span>${
          g.note ? `<p>${text(g.note)}</p>` : ''
        }</div><div class="hue-row">${g.swatches.map((s) => swatch(ctx, s.hex, brandName(ctx, s.brand))).join('')}</div></div>`,
    )
    .join('');
  const free = section.free
    .map(
      (f) =>
        `<li class="free"><button type="button" class="free-chip" data-copy="${esc(f.hex.toUpperCase())}" title="${esc(ctx.t.copyHex)}"${style(
          {
            '--c': f.hex,
            '--on': textOn(f.hex),
          },
        )}><b>${text(f.name)}</b><span class="code" data-copy-label>${esc(f.hex.toUpperCase())}</span></button><dl><dt class="label">${esc(ctx.t.why)}</dt><dd>${text(f.why)}</dd><dt class="label">${esc(ctx.t.risk)}</dt><dd>${text(f.risk)}</dd></dl></li>`,
    )
    .join('');
  return `${opener(ctx, section)}<div class="block"><div class="hues">${rows}</div><p class="note code">${text(section.basis)}</p></div>
${blockShell(`${section.id}-free`, ctx.t.freeColours, soWhat(ctx, section.soWhat), `<ul class="frees">${free}</ul>`)}`;
}

function visual(ctx: Ctx, v: Visual | undefined): string {
  if (!v) return '';
  switch (v.kind) {
    case 'gallery':
      return `<ul class="gallery gallery-${v.columns ?? 3}">${v.items
        .map((item) => {
          const name = item.brand ? brandName(ctx, item.brand) : (item.credit ?? '');
          const head = name ? `<b>${item.brand ? dot(ctx, item.brand) : ''}${esc(name)}</b>` : '';
          const link = item.href ? ext(item.href, host(item.href), 'code') : '';
          return `<li>${shot(ctx, item.image, name || (item.caption ?? ''), SIZES.wall, { ratio: v.ratio })}<div class="tile-meta">${head}${link}</div>${
            item.caption ? `<p>${text(item.caption)}</p>` : ''
          }</li>`;
        })
        .join('')}</ul>`;
    case 'cards':
      return `<ol class="cards">${v.items
        .map(
          (item, i) =>
            `<li><span class="code">${pad(i + 1)}</span><h4>${text(item.title)}</h4><p>${text(item.text)}</p>${
              item.brands?.length
                ? `<p class="who code">${item.brands.map((b) => `<span>${dot(ctx, b)}${esc(brandName(ctx, b))}</span>`).join('')}</p>`
                : ''
            }</li>`,
        )
        .join('')}</ol>`;
    case 'quotes':
      return `<div class="quotes">${v.groups
        .map(
          (g) =>
            `<div class="quote-group"><div class="quote-head"><h4>${text(g.title)}</h4>${g.text ? `<p>${text(g.text)}</p>` : ''}</div><ul>${g.items
              .map((q) => {
                const source = q.source ? ctx.sources.get(q.source) : undefined;
                return `<li><blockquote${q.lang ? ` lang="${esc(q.lang)}"` : ''}>${text(q.text)}</blockquote><p class="code">${dot(ctx, q.brand)}${esc(brandName(ctx, q.brand))}${
                  source ? ext(source.url, host(source.url)) : basisTag(ctx, q.basis)
                }</p></li>`;
              })
              .join('')}</ul></div>`,
        )
        .join('')}</div>`;
    case 'words': {
      const total = ctx.content.brands.filter((b) => !b.self).length;
      const max = Math.max(...v.items.map((i) => i.brands.length));
      return `<ul class="words">${v.items
        .map(
          (item) =>
            `<li><b>${text(item.word)}</b><span class="bar"${style({ '--share': item.brands.length / max })}></span><span class="code">${esc(
              fill(ctx.t.ofBrands, { n: item.brands.length, total }),
            )}</span><span class="who code">${item.brands.map((b) => `<span>${dot(ctx, b)}${esc(brandName(ctx, b))}</span>`).join('')}</span></li>`,
        )
        .join('')}</ul>${
        v.left?.length
          ? `<div class="left"><p class="label">${esc(ctx.t.leftToSay)}</p><ul class="chips">${v.left.map((w) => `<li>${text(w)}</li>`).join('')}</ul></div>`
          : ''
      }`;
    }
    case 'type':
      return `<ul class="types">${v.items
        .map(
          (item) =>
            `<li><b>${dot(ctx, item.brand)}${esc(brandName(ctx, item.brand))}</b><span class="specimen">${
              item.specimen ? img(ctx, item.specimen, `${brandName(ctx, item.brand)}: ${item.family}`, SIZES.half) : ''
            }</span><span class="code">${esc(item.family)}</span><span>${text(item.style)}</span>${basisTag(ctx, item.basis)}</li>`,
        )
        .join('')}</ul>`;
    case 'table':
      return `<div class="table" role="table"${style({ '--cols': v.columns.length })}><div class="tr th" role="row">${v.columns
        .map((c) => `<span role="columnheader" class="code">${text(c)}</span>`)
        .join('')}</div>${v.rows
        .map(
          (row) =>
            `<div class="tr" role="row">${row
              .map((cell, i) => `<span role="cell" data-label="${esc(v.columns[i])}">${text(cell)}</span>`)
              .join('')}</div>`,
        )
        .join('')}</div>`;
  }
}

function findings(ctx: Ctx, section: FindingsSection): string {
  const blocks = section.blocks
    .map((b, i) => {
      const aside = join([b.text && `<p class="body-l">${text(b.text)}</p>`, soWhat(ctx, b.soWhat)]);
      const foot = join([b.note && `<p class="note code">${text(b.note)}</p>`, sourceLinks(ctx, b.sources)]);
      return blockShell(blockId(section.id, b, i), b.title, aside, `${visual(ctx, b.visual)}${foot}`);
    })
    .join('');
  return `${opener(ctx, section)}${blocks}`;
}

function rebrands(ctx: Ctx, section: RebrandsSection): string {
  const { t } = ctx;
  const rows = section.items
    .map((r) => {
      const author = `${esc(r.author.name)}${r.author.confirmed ? '' : ` <span class="tag tag-unconfirmed">${esc(t.authorUnconfirmed)}</span>`}`;
      const images = r.images?.length
        ? `<div class="rb-images">${r.images.map((path) => shot(ctx, path, brandName(ctx, r.brand), SIZES.wall)).join('')}</div>`
        : '';
      return `<li class="rb"><h4 class="title-s">${dot(ctx, r.brand)}${esc(brandName(ctx, r.brand))}</h4>
<div data-label="${esc(t.whenWho)}"><p class="code">${text(r.when)}</p><p>${author}</p></div>
<div data-label="${esc(t.idea)}"><p>${text(r.idea)}</p></div>
<div data-label="${esc(t.takeaway)}" class="rb-take"><p>${text(r.takeaway)}</p></div>${images}${sourceLinks(ctx, r.sources)}</li>`;
    })
    .join('');
  return `${opener(ctx, section)}<div class="block"><div class="rb rb-head code" aria-hidden="true"><span>${esc(t.brand)}</span><span>${esc(t.whenWho)}</span><span>${esc(t.idea)}</span><span>${esc(t.takeaway)}</span></div><ol class="rbs">${rows}</ol>${
    section.note ? `<p class="note code">${text(section.note)}</p>` : ''
  }</div>`;
}

function profile(ctx: Ctx, p: Profile, index: number, total: number): string {
  const { t } = ctx;
  const brand = ctx.brands.get(p.brand);
  const name = brand?.name ?? p.brand;
  const [first, ...rest] = p.screens;
  const palette = p.palette
    .map((c) => swatch(ctx, c.hex, c.role, c.basis === 'css' || c.basis === 'capture' ? '' : basisTag(ctx, c.basis)))
    .join('');
  const fact = (label: string, value: string, extra = '') =>
    `<div class="fact"><dt class="label">${esc(label)}</dt><dd>${extra}${text(value)}</dd></div>`;
  const specimen = p.type.specimen
    ? `<span class="specimen">${img(ctx, p.type.specimen, `${name}: ${p.type.family}`, SIZES.half)}</span>`
    : '';
  const typeFact = `<div class="fact"><dt class="label">${esc(t.typeface)}</dt><dd>${specimen}<span class="code">${esc(p.type.family)}</span> ${basisTag(ctx, p.type.basis)}<br>${text(p.type.style)}</dd></div>`;
  const logo = p.logo ? `<span class="pf-logo${p.logoGround === 'dark' ? ' pf-logo-dark' : ''}">${img(ctx, p.logo, `${name} logo`, '160px')}</span>` : '';
  const screen = (s: Profile['screens'][number], sizes: string) =>
    `<figure>${shot(ctx, s.image, `${name}: ${s.caption}`, sizes, { full: s.full })}<figcaption class="code">${text(s.caption)}${
      s.full ? ` <span>/ ${esc(t.fullPage)} ↗</span>` : ''
    }</figcaption></figure>`;
  return `<article class="profile" id="profile-${esc(p.brand)}">
<header class="pf-head"><div><p class="code">${esc(t.profile)} ${pad(index + 1)} / ${pad(total)} · ${text(p.kind)}</p><h3 class="title-l">${esc(name)}</h3>${
    brand?.url ? ext(brand.url, host(brand.url), 'code') : ''
  }</div>${logo}</header>
<div class="pf-palette">${palette}</div>
<div class="pf-main"><div class="pf-screens">${first ? screen(first, SIZES.large) : ''}${
    rest.length
      ? `<div class="pf-more pf-more-${Math.min(rest.length, 3)}">${rest.map((s) => screen(s, SIZES.wall)).join('')}</div>`
      : ''
  }</div>
<dl class="pf-facts">${fact(t.promise, p.promise)}${fact(t.tone, p.tone)}${typeFact}${fact(t.imageStyle, p.imageStyle)}${fact(t.device, p.device)}</dl></div>
<dl class="pf-verdict"><div><dt class="label">${esc(t.take)}</dt><dd>${text(p.take)}</dd></div><div><dt class="label">${esc(t.avoid)}</dt><dd>${text(p.avoid)}</dd></div><div class="so"><dt class="label">${esc(
    fill(t.forBrand, { brand: ctx.content.meta.brand }),
  )}</dt><dd>${text(p.forUs)}</dd></div></dl>
${sourceLinks(ctx, p.sources)}</article>`;
}

function profiles(ctx: Ctx, section: ProfilesSection): string {
  const index = `<nav class="pf-index" aria-label="${esc(section.nav)}"><ul>${section.items
    .map((p) => `<li><a href="#profile-${esc(p.brand)}">${dot(ctx, p.brand)}${esc(brandName(ctx, p.brand))}</a></li>`)
    .join('')}</ul></nav>`;
  return `${opener(ctx, section)}${index}${section.items.map((p, i) => profile(ctx, p, i, section.items.length)).join('')}`;
}

function directionOf(ctx: Ctx, id: string | undefined): Direction | undefined {
  if (!id) return undefined;
  for (const s of ctx.content.sections) {
    if (s.type === 'directions') return s.items.find((d) => d.id === id);
  }
  return undefined;
}

function references(ctx: Ctx, section: ReferencesSection): string {
  const { t } = ctx;
  const groups = section.groups
    .map((g, i) => {
      const direction = directionOf(ctx, g.direction);
      const aside = join([
        direction &&
          `<p class="code"><a href="#direction-${esc(direction.id)}">${esc(t.feeds)} ${esc(direction.letter)}: ${esc(direction.name)}<span aria-hidden="true"> →</span></a></p>`,
        `<div><p class="label">${esc(t.whatWeTake)}</p><p class="body-l">${text(g.take)}</p></div>`,
        g.avoid && `<div><p class="label">${esc(t.whatWeAvoid)}</p><p class="body-l">${text(g.avoid)}</p></div>`,
      ]);
      const items = g.items
        .map(
          (item) =>
            `<li>${shot(ctx, item.image, item.credit, SIZES.wall)}<div class="tile-meta"><b>${esc(item.credit)}</b>${
              item.href ? ext(item.href, host(item.href), 'code') : ''
            }</div><p>${text(item.note)}</p></li>`,
        )
        .join('');
      return blockShell(`${section.id}-${i + 1}`, g.title, aside, `<ul class="gallery gallery-3">${items}</ul>`);
    })
    .join('');
  return `${opener(ctx, section)}${groups}`;
}

function chip(hex: string): string {
  return `<i class="chip"${style({ '--c': hex })}></i>`;
}

function direction(ctx: Ctx, d: Direction): string {
  const { t } = ctx;
  const vars = probeVars(d, ctx.theme.fonts.mono.stack);
  const fact = (label: string, value: string, cls = '') =>
    `<div class="${cls}"><dt class="label">${esc(label)}</dt><dd>${text(value)}</dd></div>`;
  const palette = d.palette.map((c) => swatch(ctx, c.hex, c.name)).join('');
  const sample = `<div class="dir-type"${style({
    '--display': vars['--display'],
    '--text': vars['--text'],
    '--dw': vars['--dw'],
    '--dcase': vars['--dcase'],
  })}><p class="dir-type-display">${esc(d.name)}</p><p class="dir-type-text">${text(d.idea)}</p><p class="code">${text(d.type.note)}</p></div>`;
  const probes = d.probes.map((p) => renderProbe(p, vars, ctx.assets)).join('');
  return `<article class="direction${d.recommended ? ' direction-rec' : ''}" id="direction-${esc(d.id)}">
<header class="dir-head"><span class="dir-letter">${esc(d.letter)}</span><div><p class="code">${esc(t.direction)} ${esc(d.letter)}${
    d.recommended ? ` <span class="tag tag-rec">${esc(t.recommended)}</span>` : ''
  }</p><h3 class="title-l">${text(d.name)}</h3></div><p class="lead">${text(d.idea)}</p></header>
<dl class="dir-facts">${fact(t.principle, d.principle)}${fact(t.whyWins, d.why)}${fact(t.risk, d.risk)}${fact(t.howToTest, d.test)}</dl>
<div class="dir-system"><div><p class="label">${esc(t.palette)}</p><div class="pf-palette">${palette}</div></div><div><p class="label">${esc(t.type)}</p>${sample}</div></div>
<p class="label">${esc(t.probes)}</p><div class="probes">${probes}</div></article>`;
}

function directions(ctx: Ctx, section: DirectionsSection): string {
  const { t } = ctx;
  const overview = `<ul class="dir-index">${section.items
    .map(
      (d) =>
        `<li><a href="#direction-${esc(d.id)}"><span class="dir-letter">${esc(d.letter)}</span><b class="title-s">${text(d.name)}</b>${
          d.recommended ? `<span class="tag tag-rec">${esc(t.recommended)}</span>` : ''
        }<span class="dir-idea">${text(d.idea)}</span><span class="chips-row">${d.palette.map((c) => chip(c.hex)).join('')}</span></a></li>`,
    )
    .join('')}</ul>`;
  return `${opener(ctx, section)}<div class="block">${overview}</div>${section.items.map((d) => direction(ctx, d)).join('')}`;
}

function decisions(ctx: Ctx, section: DecisionsSection): string {
  const { t } = ctx;
  const items = section.items
    .map(
      (d, i) =>
        `<li><span class="code">${pad(i + 1)}</span><h3 class="title-s">${text(d.question)}</h3><div><p class="body-l">${text(d.why)}</p>${
          d.options?.length
            ? `<p class="label">${esc(t.options)}</p><ul class="chips">${d.options.map((o) => `<li>${text(o)}</li>`).join('')}</ul>`
            : ''
        }${d.owner ? `<p class="code">${esc(t.owner)}: ${text(d.owner)}</p>` : ''}</div></li>`,
    )
    .join('');
  return `${opener(ctx, section)}<ol class="conclusions decisions">${items}</ol>`;
}

function sourcesSection(ctx: Ctx, section: SourcesSection): string {
  const { t, content } = ctx;
  const lang = content.meta.lang;
  const method = section.method
    .map(
      (m) => `<div class="row"><dt class="title-s">${text(m.title)}</dt><dd class="body-l">${text(m.text)}</dd></div>`,
    )
    .join('');
  const limits = `<div class="row"><dt class="title-s">${esc(t.limits)}</dt><dd><ul class="list">${section.limits.map((l) => `<li>${text(l)}</li>`).join('')}</ul></dd></div>`;
  const kinds = Object.keys(t.kinds) as (keyof typeof t.kinds)[];
  const groups = kinds
    .map((kind) => {
      const items = content.sources.filter((s) => (s.kind ?? 'other') === kind);
      if (!items.length) return '';
      return `<div class="row"><dt class="title-s">${esc(t.kinds[kind])}</dt><dd><ul class="links code">${items
        .map(
          (s) =>
            `<li>${ext(s.url, s.title)}<span>${esc(host(s.url))}${s.date ? ` · ${esc(formatDate(s.date, lang))}` : ''}</span></li>`,
        )
        .join('')}</ul></dd></div>`;
    })
    .join('');
  return `${opener(ctx, section)}<dl class="rows">${method}${limits}</dl>
<div class="block"><header class="block-head"><h3 class="title-s">${esc(t.links)}</h3><div class="block-aside"><p class="code">${esc(
    fill(t.capturedOn, { date: formatDate(content.meta.captured, lang) }),
  )}</p></div></header><dl class="rows rows-tight">${groups}</dl></div>`;
}

function body(ctx: Ctx, section: Section): string {
  switch (section.type) {
    case 'intro':
      return intro(ctx, section);
    case 'brief':
      return brief(ctx, section);
    case 'field':
      return field(ctx, section);
    case 'maps':
      return maps(ctx, section);
    case 'colour':
      return colour(ctx, section);
    case 'findings':
      return findings(ctx, section);
    case 'rebrands':
      return rebrands(ctx, section);
    case 'profiles':
      return profiles(ctx, section);
    case 'references':
      return references(ctx, section);
    case 'directions':
      return directions(ctx, section);
    case 'decisions':
      return decisions(ctx, section);
    case 'sources':
      return sourcesSection(ctx, section);
  }
}

function themeCss(theme: ResolvedTheme): string {
  const c = theme.colors;
  return `:root{--bg:${c.background};--fg:${c.foreground};--muted:${c.muted};--surface:${c.surface};--accent:${c.accent};--on-accent:${theme.onAccent};--cover:${c.cover};--cover-fg:${c.coverText};--line:${theme.line};--font-display:${theme.fonts.display.stack};--font-text:${theme.fonts.text.stack};--font-accent:${theme.fonts.accent.stack};--font-mono:${theme.fonts.mono.stack};--display-weight:${theme.display.weight};--display-case:${theme.display.uppercase ? 'uppercase' : 'none'};--display-tracking:${theme.display.tracking}em;--display-leading:${theme.display.leading};--radius:${theme.radius}px}`;
}

/** Every font family the page uses: the theme's and the directions'. */
export function usedFonts(content: Research) {
  const theme = resolveTheme(content);
  const list = [theme.fonts.display, theme.fonts.text, theme.fonts.accent, theme.fonts.mono];
  return { theme, list };
}

export function renderPage(content: Research, assets: Assets, fontCss: string): string {
  const theme = resolveTheme(content);
  const { meta } = content;
  const t = strings(meta.lang);
  const numbers = new Map<string, number>();
  let n = 0;
  for (const s of content.sections) if (s.type !== 'intro') numbers.set(s.id, ++n);
  const ctx: Ctx = {
    content,
    theme,
    t,
    brands: new Map(content.brands.map((b) => [b.id, b])),
    sources: new Map(content.sources.map((s) => [s.id, s])),
    assets,
    numbers,
  };

  const title = `${meta.brand}. ${meta.title}`;
  const share = assets.share
    ? meta.url
      ? new URL('share.jpg', meta.url.endsWith('/') ? meta.url : `${meta.url}/`).href
      : 'share.jpg'
    : '';
  const nav = content.sections
    .map((s) => `<li><a href="#${esc(s.id)}" data-nav-link="${esc(s.id)}">${esc(s.nav)}</a></li>`)
    .join('');
  const mark = assets.mark ?? `<span class="mark-letter">${esc([...meta.brand][0])}</span>`;
  const sections = content.sections
    .map((s) =>
      s.type === 'intro'
        ? body(ctx, s)
        : `<section id="${esc(s.id)}" class="wrap sec sec-${s.type}" data-section aria-labelledby="${esc(s.id)}-title">${body(ctx, s)}</section>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="${meta.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>${esc(title)}</title>
<meta name="description" content="${esc(meta.description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(meta.description)}">
${meta.url ? `<meta property="og:url" content="${esc(meta.url)}">\n` : ''}${
  share
    ? `<meta property="og:image" content="${esc(share)}">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n`
    : ''
}<meta name="theme-color" content="${theme.colors.cover}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<style>${fontCss}\n${themeCss(theme)}</style>
<link rel="stylesheet" href="${esc(assets.css)}">
</head>
<body data-copied="${esc(t.copied)}">
<a href="#content" class="skip">${esc(t.skip)}</a>
<div class="shell">
<header class="side" data-nav>
<div class="side-bar"><a href="#${esc(content.sections[0]?.id)}" class="mark" aria-label="${esc(meta.brand)}">${mark}</a>
<button type="button" class="menu-toggle" aria-expanded="false" aria-controls="nav" data-nav-toggle data-open-label="${esc(t.menu)}" data-close-label="${esc(t.close)}">${esc(t.menu)}</button></div>
<div id="nav" class="side-body"><nav><ul>${nav}</ul></nav>
<p class="side-foot">${esc(t.version)} ${esc(meta.version)} <span>${esc(formatDate(meta.date, meta.lang))}</span>${meta.agency ? `<br>${esc(meta.agency)}` : ''}</p></div>
</header>
<main id="content">
${sections}
<footer class="wrap foot code"><p>${esc(t.disclaimer)}</p><p>${esc(meta.agency ?? '')} · ${esc(formatDate(meta.date, meta.lang))}</p></footer>
</main>
</div>
<p class="sr-only" role="status" data-copy-status></p>
<script src="${esc(assets.js)}" defer></script>
</body>
</html>
`;
}

/** The 1200×630 page the share image is shot from. */
export function renderShare(content: Research, fontCss: string): string {
  const theme = resolveTheme(content);
  const { meta } = content;
  const size = Math.max(4, [...meta.brand].length) * 0.62;
  return `<!doctype html><html lang="${meta.lang}"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${esc(meta.brand)}</title>
<style>${fontCss}\n${themeCss(theme)}
html,body{margin:0}body{width:1200px;height:630px;box-sizing:border-box;padding:40px 48px;background:var(--cover);color:var(--cover-fg);display:flex;flex-direction:column;justify-content:space-between;font-family:var(--font-display);font-weight:var(--display-weight);text-transform:var(--display-case);letter-spacing:var(--display-tracking);overflow:hidden}
p{margin:0;font-size:44px;line-height:1;max-width:14em}h1{margin:0;font-size:min(300px,calc(1104px / ${size.toFixed(2)}));line-height:.8;white-space:nowrap}</style></head>
<body><p>${text(meta.title)}</p><h1>${esc(meta.brand)}</h1></body></html>`;
}
