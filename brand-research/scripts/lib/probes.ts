/**
 * Style probes: small live compositions that show a direction at work. Each one renders inside its own
 * shadow root, so its CSS cannot leak into the page and the page's CSS cannot reach it. The direction's
 * palette and type arrive as custom properties.
 */
import { mix, textOn } from './color.ts';
import { resolveFont } from './fonts.ts';
import { esc, style, text } from './html.ts';
import type { Direction, Probe } from './types.ts';

/** Shared by every probe, built-in or bespoke. Sizes are in `cqw`/`cqh`: shares of the probe frame. */
export const PROBE_BASE = `
:host{display:block;container-type:size;overflow:hidden}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
.root{position:relative;width:100%;height:100%;overflow:hidden;background:var(--paper);color:var(--ink);font-family:var(--text);font-size:2.1cqw;line-height:1.35;-webkit-font-smoothing:antialiased}
.display{font-family:var(--display);font-weight:var(--dw);text-transform:var(--dcase);letter-spacing:-0.02em;line-height:.95}
.mono{font-family:var(--mono);font-size:1.5cqw;letter-spacing:.04em;text-transform:uppercase}
.btn{display:inline-block;background:var(--accent);color:var(--on-accent);padding:1.3cqw 2.4cqw;font-weight:600;font-size:1.9cqw;border-radius:var(--r,0)}
`;

const BUILT_IN = `
.hero{display:grid;grid-template-columns:1fr 34%;grid-template-rows:auto 1fr}
.hero header{grid-column:1/-1;display:flex;align-items:center;gap:3cqw;padding:2.6cqw 4cqw;z-index:1}
.hero .wm{font-size:2.8cqw;margin-right:2cqw}
.hero nav{display:flex;gap:2.6cqw;font-size:1.6cqw;font-weight:500;margin-right:auto}
.hero .btn.sm{padding:.9cqw 1.6cqw;font-size:1.5cqw;background:var(--ink);color:var(--paper)}
.hero .body{padding:2cqw 4cqw 5cqw;align-self:end;display:grid;gap:2.4cqw;justify-items:start}
.hero h1{font-size:7.4cqw;font-weight:var(--dw);max-width:11em;text-wrap:balance}
.hero p{max-width:26em;font-size:2.2cqw}
.hero .art{position:absolute;inset:0 0 0 66%;background:var(--support)}
.hero .art i{position:absolute;display:block}
.hero .art i:nth-child(1){inset:auto 0 0 0;height:46%;background:var(--accent)}
.hero .art i:nth-child(2){left:18%;top:20%;width:64%;aspect-ratio:1;border-radius:50%;background:var(--paper)}
.hero .art i:nth-child(3){left:18%;right:18%;bottom:14%;height:1.2cqw;background:var(--ink)}
.hero.photo{grid-template-columns:1fr 46%}
.hero.photo .art{inset:0 0 0 54%}
.photo img{display:block;width:100%;height:100%;object-fit:cover}
@container (max-width:480px){
.hero{grid-template-columns:1fr;grid-template-rows:auto 1fr 26%;font-size:4.4cqw}
.hero header{padding:5cqw 6cqw}.hero .wm{font-size:6cqw;margin-right:auto}.hero nav{display:none}
.hero .btn.sm{font-size:3.4cqw;padding:2cqw 3.4cqw}
.hero .body{padding:2cqw 6cqw 7cqw;gap:4.6cqw}.hero h1{font-size:13cqw}.hero p{font-size:4.4cqw}
.hero .btn{font-size:4.2cqw;padding:3cqw 5cqw}
.hero .art{position:relative;inset:auto;grid-row:3}
.hero .art i:nth-child(1){inset:0 0 0 50%;height:auto}
.hero .art i:nth-child(2){left:8%;top:18%;width:auto;height:64%}
.hero .art i:nth-child(3){display:none}
.hero.photo{grid-template-columns:1fr;grid-template-rows:auto 1fr 36%}.hero.photo .art{inset:auto}
}

.stage{display:grid;place-items:center;background:var(--support);color:var(--ink);font-size:2.9cqw}
.stage .mono{font-size:2.1cqw}
.sheet{width:58cqw;height:88cqh;background:var(--paper);padding:4.4cqw;display:flex;flex-direction:column;gap:2cqw;position:relative;box-shadow:0 1.2cqw 3cqw rgb(0 0 0/.12)}
.sheet .top{display:flex;justify-content:space-between;align-items:baseline;gap:2cqw}
.sheet .wm{font-size:4.6cqw}
.sheet dl{display:grid;margin-top:auto}
.sheet dl div{display:flex;justify-content:space-between;gap:2cqw;padding:1.5cqw 0;border-top:1px solid color-mix(in srgb,var(--ink) 22%,transparent)}
.sheet .total{border-top:.4cqw solid var(--ink);padding-top:1.8cqw;display:flex;justify-content:space-between;align-items:baseline;font-weight:600}
.sheet .total b{font-size:7cqw}
.sheet .stamp{position:absolute;right:4cqw;top:16cqw;border:.5cqw solid var(--accent);color:var(--accent);padding:.8cqw 2cqw;font-size:3.6cqw;transform:rotate(-8deg)}

.note{width:78cqw;background:var(--paper);padding:5cqw;display:grid;gap:2.6cqw;box-shadow:0 1.2cqw 3cqw rgb(0 0 0/.12);border-radius:var(--r,0)}
.note .from{display:flex;align-items:center;gap:1.8cqw}
.note .from i{width:4.4cqw;height:4.4cqw;border-radius:50%;background:var(--accent)}
.note .from span:last-child{margin-left:auto;opacity:.6}
.note h2{font-size:6.8cqw;font-weight:var(--dw);text-wrap:balance}
.note.photo{padding:0;gap:0;overflow:hidden;width:70cqw}
.note.photo>img{height:30cqh}
.note.photo .in{padding:3.2cqw 4.4cqw 3.6cqw;display:grid;gap:1.8cqw}
.note.photo h2{font-size:5.2cqw}
.note .sig{border-left:.6cqw solid var(--accent);padding-left:2cqw;font-weight:600}

.sign{background:var(--accent);color:var(--on-accent);display:flex;flex-direction:column;justify-content:space-between;padding:6cqw}
.sign h2{font-size:15cqw;font-weight:var(--dw);max-width:8em;text-wrap:balance}
.sign footer{display:flex;justify-content:space-between;align-items:baseline;gap:3cqw}
.sign .wm{font-size:4.8cqw}.sign .mono{font-size:2.3cqw}

.post{height:86cqh;width:86cqh;background:var(--ink);color:var(--paper);padding:5cqw;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1.2cqw 3cqw rgb(0 0 0/.12)}
.post h2{font-size:7.2cqw;font-weight:var(--dw);text-wrap:balance}
.post .tag{align-self:flex-start;background:var(--accent);color:var(--on-accent);padding:.9cqw 1.8cqw}
.post .wm{font-size:4.2cqw}
.post.photo{position:relative;color:#fff;overflow:hidden}
.post.photo>img{position:absolute;inset:0}
.post.photo::before{content:"";position:absolute;inset:0;z-index:1;background:linear-gradient(to top,rgb(0 0 0/.72),rgb(0 0 0/.18) 55%,rgb(0 0 0/.3))}
.post.photo>:not(img){position:relative;z-index:2}
`;

/** On a phone a wide probe turns upright, so its text stays readable. */
const NARROW: Partial<Record<Probe['kind'], string>> = { hero: '4 / 5' };

const RATIO: Record<Probe['kind'], string> = {
  hero: '16 / 9',
  document: '4 / 3',
  message: '4 / 3',
  sign: '4 / 3',
  social: '4 / 3',
  custom: '4 / 3',
};

function builtIn(probe: Exclude<Probe, { kind: 'custom' }>, image: (path: string) => string | undefined): string {
  const src = 'image' in probe && probe.image ? image(probe.image) : undefined;
  const photo = src ? `<img src="${esc(src)}" alt="">` : '';
  switch (probe.kind) {
    case 'hero':
      return `<div class="root hero${photo ? ' photo' : ''}"><header><b class="wm display">${esc(probe.brand)}</b><nav>${(
        probe.nav ?? []
      )
        .map((item) => `<span>${esc(item)}</span>`)
        .join('')}</nav><span class="btn sm">${esc(probe.cta)}</span></header>
<div class="body"><h1 class="display">${text(probe.headline)}</h1><p>${text(probe.text)}</p><span class="btn">${esc(probe.cta)}</span></div>
<div class="art">${photo || '<i></i><i></i><i></i>'}</div></div>`;
    case 'document':
      return `<div class="root stage"><div class="sheet"><div class="top"><b class="wm display">${esc(probe.brand)}</b><span class="mono">${esc(probe.label)} / ${esc(probe.number)}</span></div>
<dl>${probe.rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
<div class="total"><span>${esc(probe.total[0])}</span><b class="display">${esc(probe.total[1])}</b></div>${
        probe.stamp ? `<span class="stamp display">${esc(probe.stamp)}</span>` : ''
      }</div></div>`;
    case 'message':
      return `<div class="root stage"><div class="note${photo ? ' photo' : ''}">${photo}<div class="in"${photo ? '' : ' style="display:contents"'}><div class="from"><i></i><b>${esc(probe.brand)}</b><span class="mono">now</span></div>
<h2 class="display">${text(probe.headline)}</h2>${probe.lines.map((line) => `<p>${text(line)}</p>`).join('')}
<p class="sig">${text(probe.signature)}</p></div></div></div>`;
    case 'sign':
      return `<div class="root sign"><h2 class="display">${text(probe.line)}</h2><footer><b class="wm display">${esc(probe.brand)}</b>${
        probe.detail ? `<span class="mono">${esc(probe.detail)}</span>` : ''
      }</footer></div>`;
    case 'social':
      return `<div class="root stage"><div class="post${photo ? ' photo' : ''}">${photo}${
        probe.tag ? `<span class="tag mono">${esc(probe.tag)}</span>` : '<span></span>'
      }<h2 class="display">${text(probe.headline)}</h2><b class="wm display">${esc(probe.brand)}</b></div></div>`;
  }
}

/** Custom properties a direction hands to its probes. */
export function probeVars(direction: Direction, mono: string): Record<string, string | number> {
  const pick = (role: string) => direction.palette.find((c) => c.role === role)?.hex;
  const paper = pick('paper') ?? '#FFFFFF';
  const ink = pick('ink') ?? '#111111';
  const accent = pick('accent') ?? ink;
  const support = pick('support') ?? mix(paper, ink, 0.08);
  return {
    '--paper': paper,
    '--ink': ink,
    '--accent': accent,
    '--support': support,
    '--on-accent': textOn(accent, ink, paper),
    '--on-support': textOn(support, ink, paper),
    '--display': resolveFont(direction.type.display).stack,
    '--text': resolveFont(direction.type.text).stack,
    '--mono': mono,
    '--dw': direction.type.weight ?? 700,
    '--dcase': direction.type.uppercase ? 'uppercase' : 'none',
  };
}

const RASTER = ['webp', 'jpg', 'jpeg', 'png', 'avif'];

/** A path inside the content folder to a raster image: `images/x.webp`. */
export function isLocalImage(path: string): boolean {
  return (
    new RegExp(`^[\\w][\\w./-]*\\.(?:${RASTER.join('|')})$`, 'i').test(path) &&
    !path.includes('..') &&
    !path.includes('//')
  );
}

interface Ref {
  /** The whole match and where the path sits in it. */
  match: string;
  index: number;
  path: string;
}

/** Every `src="…"` and `url(…)` of the markup that is not a data URI, a fragment or a remote URL. */
function probeRefs(markup: string): Ref[] {
  const refs: Ref[] = [];
  const patterns = [
    /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi,
  ];
  for (const pattern of patterns) {
    for (const m of markup.matchAll(pattern)) {
      const path = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (!path || /^(?:data:|#)/i.test(path) || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(path)) continue;
      refs.push({ match: m[0], index: m.index ?? 0, path });
    }
  }
  return refs.sort((a, b) => a.index - b.index);
}

/** Local images a bespoke probe uses, relative to the content folder. */
export function probeImages(markup: string): string[] {
  return [
    ...new Set(
      probeRefs(markup)
        .map((r) => r.path)
        .filter(isLocalImage),
    ),
  ];
}

/** Points the local images of a bespoke probe at their place in the built site. */
export function rewriteProbeImages(markup: string, image: (path: string) => string | undefined): string {
  let out = '';
  let last = 0;
  for (const ref of probeRefs(markup)) {
    if (!isLocalImage(ref.path)) continue;
    const to = image(ref.path);
    if (!to) continue;
    out += markup.slice(last, ref.index) + ref.match.replace(ref.path, to);
    last = ref.index + ref.match.length;
  }
  return out + markup.slice(last);
}

/** Bespoke markup may not run code or pull anything from outside. */
export function probeProblems(markup: string): string[] {
  const problems: string[] = [];
  if (/<script\b/i.test(markup)) problems.push('contains a <script>');
  if (/\son\w+\s*=/i.test(markup)) problems.push('contains an inline event handler');
  if (/<(?:iframe|object|embed|link)\b/i.test(markup)) problems.push('embeds an outside resource');
  if (/(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(markup) || /url\(\s*["']?(?:https?:)?\/\//i.test(markup)) {
    problems.push('loads a remote URL');
  }
  if (/\ssrcset\s*=/i.test(markup)) problems.push('uses srcset (give one local file in src)');
  for (const ref of probeRefs(markup)) {
    if (!isLocalImage(ref.path))
      problems.push(
        `refers to "${ref.path}": only local raster images of the content folder are allowed (${RASTER.join(', ')})`,
      );
  }
  if (/@import\b/i.test(markup)) problems.push('uses @import');
  if (/@font-face\b/i.test(markup))
    problems.push('declares @font-face (declare fonts in the theme or direction instead)');
  return problems;
}

export function renderProbe(
  probe: Probe,
  vars: Record<string, string | number>,
  assets: { probe(file: string): string; image(path: string): string | undefined },
): string {
  const custom = probe.kind === 'custom';
  const body = custom
    ? `<div class="root">${rewriteProbeImages(assets.probe(probe.file), assets.image)}</div>`
    : builtIn(probe, assets.image);
  const credit = 'credit' in probe && probe.credit ? `<span class="code probe-credit">${esc(probe.credit)}</span>` : '';
  const css = custom ? PROBE_BASE : PROBE_BASE + BUILT_IN;
  const ratio = (custom && probe.ratio) || RATIO[probe.kind];
  const narrow = (custom ? probe.ratioNarrow : NARROW[probe.kind]) ?? ratio;
  const wide = probe.wide ?? probe.kind === 'hero';
  return `<figure class="probe${wide ? ' probe-wide' : ''}"><div class="probe-frame" data-stage data-probe="${probe.kind}"${style(
    {
      ...vars,
      '--ratio': ratio,
      '--ratio-narrow': narrow,
    },
  )}><template shadowrootmode="open"><style>${css}</style>${body}</template></div>
<figcaption><b>${esc(probe.title)}</b>${probe.note ? `<span>${text(probe.note)}</span>` : ''}${credit}</figcaption></figure>`;
}
