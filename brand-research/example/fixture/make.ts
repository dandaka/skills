/**
 * Regenerates the example's captures. Every brand here is invented: the script writes small fake
 * landing pages, serves them locally and runs the real capture on them, so the example is also an
 * end-to-end test of capture (cookie banner, lazy content, a blocked site).
 *
 *   bun example/fixture/make.ts
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exec, runId, Session } from '../../scripts/lib/browser.ts';
import { toWebp } from '../../scripts/lib/images.ts';

interface Site {
  id: string;
  name: string;
  layout: 'split' | 'center' | 'dark' | 'photo';
  bg: string;
  fg: string;
  accent: string;
  soft: string;
  font: string;
  weight: number;
  headline: string;
  sub: string;
  cta: string;
  features: [string, string][];
  cookie?: boolean;
}

const SITES: Site[] = [
  {
    id: 'halvorn',
    name: 'Halvorn',
    layout: 'split',
    bg: '#F4F7F2',
    fg: '#10301F',
    accent: '#1E9E5A',
    soft: '#CFE8D6',
    font: 'Helvetica Neue, Arial, sans-serif',
    weight: 700,
    headline: 'Smart climate for every greenhouse',
    sub: 'One controller for heat, vents and light. Works with the sensors you already have.',
    cta: 'Book a demo',
    features: [
      ['All-in-one platform', 'Heating, venting and lighting in one place.'],
      ['Smart alerts', 'Know before the frost does.'],
      ['Trusted by 900 growers', 'From hobby tunnels to two-hectare glass.'],
    ],
    cookie: true,
  },
  {
    id: 'mossbank',
    name: 'Mossbank',
    layout: 'photo',
    bg: '#0F3D2E',
    fg: '#F2F5EC',
    accent: '#B7F34D',
    soft: '#1C5A45',
    font: 'Georgia, serif',
    weight: 400,
    headline: 'Grow more with less guesswork',
    sub: 'Climate control that learns your crop and saves a fifth of your heating bill.',
    cta: 'Start free trial',
    features: [
      ['Learns your crop', 'Setpoints adjust as the season moves.'],
      ['Saves energy', 'A fifth off the heating bill, on average.'],
      ['Smart from day one', 'Installed in an afternoon.'],
    ],
  },
  {
    id: 'quillfarm',
    name: 'Quillfarm',
    layout: 'center',
    bg: '#FFFFFF',
    fg: '#151A2D',
    accent: '#5B4BFF',
    soft: '#E7E4FF',
    font: 'Helvetica Neue, Arial, sans-serif',
    weight: 600,
    headline: 'The smart platform for modern growers',
    sub: 'Dashboards, automations and reports for your whole operation.',
    cta: 'Get started',
    features: [
      ['Dashboards', 'Every zone on one screen.'],
      ['Automations', 'Rules without code.'],
      ['Reports', 'Export for your agronomist.'],
    ],
  },
  {
    id: 'northglass',
    name: 'Northglass',
    layout: 'dark',
    bg: '#0B1220',
    fg: '#EAF0FF',
    accent: '#3D7BFF',
    soft: '#16233D',
    font: 'Helvetica Neue, Arial, sans-serif',
    weight: 500,
    headline: 'Precision climate, powered by data',
    sub: 'Industrial control for glasshouses above one hectare.',
    cta: 'Talk to sales',
    features: [
      ['Precision', 'Half-degree control across forty zones.'],
      ['Data', 'Ten years of history, one query away.'],
      ['Scale', 'Built for crews, shifts and audits.'],
    ],
  },
  {
    id: 'petrichor',
    name: 'Petrichor Labs',
    layout: 'split',
    bg: '#FFF6EC',
    fg: '#2B1B12',
    accent: '#F26B21',
    soft: '#FFD9BD',
    font: 'Georgia, serif',
    weight: 700,
    headline: 'Water only when the soil asks',
    sub: 'Irrigation sensors and valves for market gardens.',
    cta: 'See the kit',
    features: [
      ['Soil first', 'Probes at three depths.'],
      ['Simple valves', 'Fits any half-inch line.'],
      ['No subscription', 'Buy the kit, own the data.'],
    ],
  },
  {
    id: 'sunwell',
    name: 'Sunwell',
    layout: 'center',
    bg: '#FFFBEA',
    fg: '#1F1A05',
    accent: '#E0A800',
    soft: '#FFE89A',
    font: 'Courier New, monospace',
    weight: 700,
    headline: 'Light recipes for leafy crops',
    sub: 'LED schedules tuned by variety. Plug in and pick a recipe.',
    cta: 'Browse recipes',
    features: [
      ['Forty recipes', 'Lettuce, basil, pak choi and more.'],
      ['Any fixture', 'Works with standard dimmable drivers.'],
      ['Open data', 'Every recipe is published.'],
    ],
  },
  {
    id: 'greywater',
    name: 'Greywater',
    layout: 'dark',
    bg: '#111111',
    fg: '#F1F1F1',
    accent: '#FF3B30',
    soft: '#242424',
    font: 'Arial Black, Impact, sans-serif',
    weight: 900,
    headline: 'Pumps that do not quit',
    sub: 'Workshop-grade pumps and fittings, shipped next day.',
    cta: 'Shop pumps',
    features: [
      ['Rebuildable', 'Every seal is a stock part.'],
      ['Next day', 'Order by four.'],
      ['Five-year cover', 'No forms.'],
    ],
  },
  {
    id: 'okra',
    name: 'Okra & Co',
    layout: 'photo',
    bg: '#E9E2D0',
    fg: '#2C2A22',
    accent: '#7A4E2D',
    soft: '#D5C9AC',
    font: 'Georgia, serif',
    weight: 400,
    headline: 'Seeds with a story',
    sub: 'Heritage vegetable seed, saved by forty family farms.',
    cta: 'Open the catalogue',
    features: [
      ['Saved by hand', 'Forty farms, three hundred varieties.'],
      ['Grown out yearly', 'Fresh seed, tested germination.'],
      ['Letters included', 'Each packet comes with the grower’s note.'],
    ],
  },
];

function logo(site: Site): string {
  const initial = site.name[0];
  return `<a href="/" class="logo"><svg viewBox="0 0 ${site.name.length * 13 + 40} 28" height="28" fill="${site.fg}"><circle cx="14" cy="14" r="12" fill="${site.accent}"/><text x="14" y="19" font-size="14" font-weight="700" text-anchor="middle" fill="${site.bg}" font-family="Arial">${initial}</text><text x="34" y="20" font-size="19" font-weight="700" font-family="${site.font.replace(/"/g, '')}">${site.name.replace('&', '&amp;')}</text></svg></a>`;
}

function art(site: Site): string {
  switch (site.layout) {
    case 'split':
      return `<div class="art"><div class="card"><b>24.5°</b><span>Zone 2 · vents 40%</span></div><div class="card small"><span>Humidity</span><b>71%</b></div><i class="blob"></i></div>`;
    case 'photo':
      return `<div class="art photo"><i></i><i></i><i></i><i></i><i></i></div>`;
    case 'dark':
      return `<div class="art grid">${Array.from({ length: 24 }, (_, i) => `<i style="height:${20 + ((i * 37) % 70)}%"></i>`).join('')}</div>`;
    case 'center':
      return `<div class="art screen"><div></div><div></div><div></div><div></div><div></div><div></div></div>`;
  }
}

function page(site: Site): string {
  const centered = site.layout === 'center';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${site.name.replace('&', '&amp;')}: ${site.headline}</title>
<meta name="description" content="${site.sub}"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box;margin:0}
body{background:${site.bg};color:${site.fg};font-family:${site.font};-webkit-font-smoothing:antialiased}
header{display:flex;align-items:center;gap:32px;padding:24px 56px;position:sticky;top:0;background:${site.bg};z-index:2}
header nav{display:flex;gap:28px;margin-left:auto;font:500 15px Helvetica Neue,Arial,sans-serif}
.btn{display:inline-block;background:${site.accent};color:${site.layout === 'dark' || site.id === 'quillfarm' ? '#fff' : site.id === 'mossbank' ? '#0F3D2E' : '#fff'};padding:16px 26px;border-radius:${site.layout === 'center' ? 999 : site.id === 'greywater' ? 0 : 8}px;font:600 16px Helvetica Neue,Arial,sans-serif;text-decoration:none}
.hero{min-height:804px;display:grid;grid-template-columns:${centered ? '1fr' : '1.05fr 1fr'};gap:48px;align-items:center;padding:32px 56px 72px;${centered ? 'text-align:center;justify-items:center;align-content:center' : ''}}
h1{font-size:${site.id === 'greywater' ? 104 : centered ? 72 : 76}px;line-height:${site.id === 'greywater' ? 0.9 : 1.02};font-weight:${site.weight};letter-spacing:-0.03em;${site.id === 'greywater' ? 'text-transform:uppercase;' : ''}max-width:${centered ? 14 : 10}em}
.hero p{font:400 21px/1.45 Helvetica Neue,Arial,sans-serif;max-width:30em;margin:28px ${centered ? 'auto' : '0'} 36px;opacity:.82}
.art{position:relative;height:520px;border-radius:24px;background:${site.soft};overflow:hidden;width:100%}
.card{position:absolute;left:48px;top:64px;background:${site.bg};border-radius:16px;padding:28px 32px;box-shadow:0 20px 60px rgb(0 0 0/.12);font:500 15px Helvetica Neue,Arial,sans-serif;display:grid;gap:8px}
.card b{font-size:64px;letter-spacing:-0.03em}.card.small{left:auto;right:40px;top:280px}.card.small b{font-size:40px}
.blob{position:absolute;right:-80px;bottom:-120px;width:360px;height:360px;border-radius:50%;background:${site.accent}}
.photo{display:grid;grid-template-columns:repeat(5,1fr);gap:0;background:linear-gradient(160deg,${site.soft},${site.accent})}
.photo i{border-right:2px solid ${site.bg};opacity:.5}
.grid{display:flex;align-items:flex-end;gap:10px;padding:40px}.grid i{flex:1;background:${site.accent};border-radius:4px 4px 0 0}
.screen{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:32px;max-width:980px;height:340px;margin-top:8px}.screen div{background:${site.bg};border-radius:12px}
section{padding:96px 56px}
.features{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
.features div{background:${site.soft};border-radius:20px;padding:36px;min-height:300px;display:flex;flex-direction:column;justify-content:flex-end;gap:12px}
.features h3{font-size:30px;font-weight:${site.weight};letter-spacing:-0.02em}.features p{font:400 17px/1.4 Helvetica Neue,Arial,sans-serif;opacity:.8}
h2{font-size:52px;font-weight:${site.weight};letter-spacing:-0.025em;max-width:14em;margin-bottom:48px}
.quote{background:${site.fg};color:${site.bg}}.quote blockquote{font-size:44px;line-height:1.15;max-width:20em;font-weight:${site.weight}}
.late{opacity:0;transform:translateY(40px);transition:all .3s}.late.in{opacity:1;transform:none}
footer{padding:56px;font:400 14px Helvetica Neue,Arial,sans-serif;display:flex;justify-content:space-between;border-top:1px solid ${site.soft}}
.cookie{position:fixed;left:24px;right:24px;bottom:24px;background:#fff;color:#111;border-radius:16px;padding:24px 28px;display:flex;gap:24px;align-items:center;box-shadow:0 12px 48px rgb(0 0 0/.25);font:400 15px Helvetica Neue,Arial,sans-serif;z-index:9}
.cookie button{margin-left:auto;background:#111;color:#fff;border:0;border-radius:8px;padding:12px 20px;font:600 14px Helvetica Neue,Arial,sans-serif}
</style></head><body>
<header>${logo(site)}<nav><span>Product</span><span>Pricing</span><span>Growers</span><span>Journal</span></nav><a class="btn" style="padding:10px 18px;font-size:14px" href="#">${site.cta}</a></header>
<main><div class="hero"><div><h1>${site.headline}</h1><p>${site.sub}</p><a class="btn" href="#">${site.cta}</a></div>${art(site)}</div>
<section><h2>${site.features[0]?.[0]}, and the rest of the season</h2><div class="features">${site.features.map(([t, d]) => `<div class="late"><h3>${t}</h3><p>${d}</p></div>`).join('')}</div></section>
<section class="quote"><blockquote class="late">“We stopped walking the tunnels at night.”</blockquote></section>
<section><h2>Ready when the weather turns</h2><a class="btn" href="#">${site.cta}</a></section></main>
<footer><span>${site.name.replace('&', '&amp;')} is an invented brand for a test fixture.</span><span>Privacy · Terms</span></footer>
${site.cookie ? '<div class="cookie" id="cookie-consent"><span>We use cookies to keep the greenhouse warm.</span><button onclick="this.parentElement.remove()">Accept all</button></div>' : ''}
<script>
const seen = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) e.target.classList.add('in'); });
for (const el of document.querySelectorAll('.late')) seen.observe(el);
</script></body></html>`;
}

interface Poster {
  id: string;
  bg: string;
  fg: string;
  accent: string;
  font: string;
  weight: number;
  upper?: boolean;
  kind: 'label' | 'manual' | 'type' | 'grid' | 'ticket' | 'stamp';
  line: string;
  small: string;
}

/** Invented work from outside the category, for the references section. */
const POSTERS: Poster[] = [
  { id: 'ref-almanac', bg: '#EFE7D6', fg: '#1D1B16', accent: '#C2371B', font: 'Georgia, serif', weight: 400, kind: 'label', line: 'Almanac No. 12', small: 'Sow · Tend · Lift' },
  { id: 'ref-seedbank', bg: '#1D1B16', fg: '#EFE7D6', accent: '#E0A800', font: 'Georgia, serif', weight: 400, kind: 'stamp', line: 'Kept since 1904', small: 'Registry of varieties' },
  { id: 'ref-fieldnotes', bg: '#F7F4EC', fg: '#23261F', accent: '#3F6B4F', font: 'Courier New, monospace', weight: 700, kind: 'manual', line: 'Field notes', small: 'Week 14 · bed 3 · 11°C' },
  { id: 'ref-gauge', bg: '#F2F2F0', fg: '#101010', accent: '#FF4F00', font: 'Helvetica Neue, Arial, sans-serif', weight: 700, kind: 'grid', line: '24.5°', small: 'One number per screen' },
  { id: 'ref-timetable', bg: '#FFFFFF', fg: '#0B1220', accent: '#0B5FFF', font: 'Helvetica Neue, Arial, sans-serif', weight: 500, kind: 'ticket', line: 'Dep. 06:40', small: 'Platform 2 · on time' },
  { id: 'ref-switch', bg: '#101010', fg: '#F2F2F0', accent: '#B7F34D', font: 'Arial Black, Impact, sans-serif', weight: 900, upper: true, kind: 'type', line: 'On / Off', small: 'Two states, no menu' },
];

function poster(p: Poster): string {
  const shapes: Record<Poster['kind'], string> = {
    label: `<div style="position:absolute;inset:60px;border:3px solid ${p.fg}"></div><div style="position:absolute;inset:76px;border:1px solid ${p.fg}"></div><div style="position:absolute;right:120px;top:120px;width:120px;height:120px;border-radius:50%;background:${p.accent}"></div>`,
    stamp: `<div style="position:absolute;right:100px;bottom:90px;width:260px;height:260px;border-radius:50%;border:6px solid ${p.accent};transform:rotate(-12deg)"></div><div style="position:absolute;right:130px;bottom:120px;width:200px;height:200px;border-radius:50%;border:2px solid ${p.accent};transform:rotate(-12deg)"></div>`,
    manual: `${Array.from({ length: 9 }, (_, i) => `<div style="position:absolute;left:100px;right:100px;top:${330 + i * 40}px;height:1px;background:${p.fg};opacity:.35"></div>`).join('')}<div style="position:absolute;left:100px;top:320px;width:8px;height:340px;background:${p.accent}"></div>`,
    grid: `<div style="position:absolute;left:100px;right:100px;bottom:100px;height:14px;background:${p.fg}"></div><div style="position:absolute;left:100px;bottom:100px;height:14px;width:46%;background:${p.accent}"></div>`,
    ticket: `<div style="position:absolute;left:0;right:0;top:0;height:120px;background:${p.accent}"></div><div style="position:absolute;left:100px;right:100px;bottom:140px;border-top:2px dashed ${p.fg}"></div>`,
    type: `<div style="position:absolute;right:100px;top:100px;width:220px;height:110px;border-radius:999px;background:${p.accent}"></div><div style="position:absolute;right:108px;top:108px;width:94px;height:94px;border-radius:50%;background:${p.bg}"></div>`,
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>${p.id}</title><style>*{margin:0}body{width:1200px;height:750px;background:${p.bg};color:${p.fg};font-family:${p.font};position:relative;overflow:hidden}
h1{position:absolute;left:100px;top:${p.kind === 'ticket' ? 220 : 130}px;font-size:${p.kind === 'grid' ? 300 : 124}px;font-weight:${p.weight};letter-spacing:-0.03em;line-height:.95;${p.upper ? 'text-transform:uppercase;' : ''}max-width:8em}
p{position:absolute;left:104px;bottom:${p.kind === 'grid' ? 150 : 110}px;font:500 26px Courier New,monospace;letter-spacing:.04em;text-transform:uppercase}</style></head>
<body>${shapes[p.kind]}<h1>${p.line}</h1><p>${p.small}</p></body></html>`;
}

const example = resolve(import.meta.dir, '..');
const scripts = resolve(import.meta.dir, '../../scripts');
const work = mkdtempSync(join(tmpdir(), 'brand-research-fixture-'));
const pages = new Map<string, string>();
for (const site of SITES) pages.set(`/${site.id}/`, page(site));
for (const p of POSTERS) pages.set(`/${p.id}/`, poster(p));

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    // One invented site that answers like a bot wall, to prove capture reports it.
    if (path === '/walled/') {
      return new Response('<title>Just a moment...</title><p>Checking your browser</p>', { status: 403, headers: { 'content-type': 'text/html' } });
    }
    const html = pages.get(path);
    return html ? new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) : new Response('Not found', { status: 404 });
  },
});
const origin = `http://localhost:${server.port}`;

try {
  const targets = [
    ...SITES.map((s) => ({ id: s.id, name: s.name, url: `${origin}/${s.id}/` })),
    { id: 'walled', name: 'Walled (must fail)', url: `${origin}/walled/` },
  ];
  writeFileSync(join(work, 'capture.json'), JSON.stringify(targets, null, 2));
  const run = await exec(['bun', join(scripts, 'capture.ts'), work], { timeout: 180_000 });
  console.log(run.stdout.trim());
  if (!/FAILED walled/.test(run.stdout)) throw new Error('the walled site should have been reported as failed');
  if (/FAILED (?!walled)/.test(run.stdout)) throw new Error(`a fixture site failed to capture:\n${run.stdout}\n${run.stderr}`);

  const out = join(example, 'captures');
  rmSync(out, { recursive: true, force: true });
  const keep = /^(first|first-720|screen-2|screen-2-720|screen-3|screen-3-720|full|headline|logo|data)\./;
  for (const site of SITES) {
    mkdirSync(join(out, site.id), { recursive: true });
    for (const file of readdirSync(join(work, 'captures', site.id))) {
      if (keep.test(file)) cpSync(join(work, 'captures', site.id, file), join(out, site.id, file));
    }
  }

  const session = new Session(`br-${runId()}-posters`);
  try {
    mkdirSync(join(out, 'refs'), { recursive: true });
    await session.run(['open', `${origin}/${POSTERS[0]?.id}/`]);
    await session.run(['set', 'viewport', '1200', '750']);
    for (const p of POSTERS) {
      await session.run(['open', `${origin}/${p.id}/`]);
      const png = join(work, `${p.id}.png`);
      await session.run(['screenshot', png]);
      if (!existsSync(png)) throw new Error(`poster ${p.id} was not captured`);
      await toWebp(png, join(out, 'refs', `${p.id}.webp`), { width: 960, quality: 76 });
    }
  } finally {
    await session.close();
  }
  console.log(`Fixture written to ${out}`);
} finally {
  server.stop(true);
  rmSync(work, { recursive: true, force: true });
}
