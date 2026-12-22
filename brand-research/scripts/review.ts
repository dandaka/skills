/**
 * Reviews the built site in a real browser at 1440 and 390 px: screenshots of every section, plus checks
 * for horizontal overflow, broken images, empty stages, colliding map labels, clipped probes, tiny text,
 * console errors, absolute URLs and forbidden words. Also shoots the share image into dist/share.jpg.
 *
 *   bun review.ts <content-dir> [--out <dist>] [--only 1440|390] [--no-shots]
 *
 * Serves dist under a sub-path to prove it can be deployed there. Screenshots go to
 * <content-dir>/review/<width>/NN-<section>-K.jpg with an overview per width. Exits 1 on any error.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { closeAll, closeOnExit, exec, runId, Session } from './lib/browser.ts';
import { findForbidden } from './lib/check.ts';
import { args } from './lib/cli.ts';
import { loadContent } from './lib/load.ts';
import { sheetGroups } from './lib/sheets.ts';
import { buildSite } from './lib/site.ts';

const VIEWS = [
  { width: 1440, height: 900, perFile: 2 },
  { width: 390, height: 844, perFile: 3 },
];
const SUBPATH = '/research-preview-x1/';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
};

interface Finding {
  level: 'error' | 'warn';
  view: number;
  message: string;
}

/** Makes the page still and complete: no smooth scrolling, every image loaded, fonts ready. */
const PREPARE = `(async () => {
  const style = document.createElement('style');
  style.textContent = 'html{scroll-behavior:auto!important}*,*::before,*::after{transition:none!important;animation:none!important}';
  document.head.append(style);
  for (const img of document.images) img.loading = 'eager';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))), sleep(12000)]);
  await Promise.race([document.fonts.ready, sleep(3000)]);
  window.dispatchEvent(new Event('resize'));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await sleep(200);
  // On a phone the bar sticks to the top and would cover the first lines of a section.
  const bar = document.querySelector('.side');
  const cover = bar && getComputedStyle(bar).position === 'sticky' && bar.offsetHeight < innerHeight / 2 ? bar.offsetHeight : 0;
  return [...document.querySelectorAll('[data-section]')].map((s) => {
    const r = s.getBoundingClientRect();
    const top = Math.max(0, Math.round(r.top + scrollY) - cover);
    return { id: s.id, top, height: Math.round(r.bottom + scrollY) - top };
  });
})()`;

const CHECKS = `(() => {
  const out = [];
  const add = (level, message) => out.push({ level, message });
  const name = (el) => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) {
      parts.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : n.classList[0] ? '.' + n.classList[0] : ''));
      if (n.id) break;
    }
    return parts.join(' > ');
  };
  const vw = document.documentElement.clientWidth;
  const hits = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

  if (document.documentElement.scrollWidth > vw + 1) add('error', 'the page scrolls sideways: content is ' + document.documentElement.scrollWidth + 'px wide in a ' + vw + 'px window');
  const clipped = (el) => { for (let n = el.parentElement; n; n = n.parentElement) { const s = getComputedStyle(n); if (/hidden|clip|auto|scroll/.test(s.overflowX)) return true; } return false; };
  let wide = 0;
  for (const el of document.querySelectorAll('main *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || (r.right <= vw + 1 && r.left >= -1) || clipped(el)) continue;
    if (wide++ < 6) add('error', 'sticks out of the window by ' + Math.round(Math.max(r.right - vw, -r.left)) + 'px: ' + name(el));
  }
  for (const img of document.images) if (!img.complete || img.naturalWidth === 0) add('error', 'broken image: ' + img.getAttribute('src'));
  for (const el of document.querySelectorAll('.img-missing')) add('error', 'missing image: ' + el.textContent);
  const cover = document.querySelector('.cover-name');
  if (cover && cover.getBoundingClientRect().right > cover.parentElement.getBoundingClientRect().right + 1) add('error', 'the brand name on the cover is cut off');

  for (const stage of document.querySelectorAll('[data-stage]')) {
    const r = stage.getBoundingClientRect();
    if (r.height < 60 || r.width < 60) { add('error', 'empty stage: ' + name(stage)); continue; }
    if (stage.hasAttribute('data-probe')) {
      const root = stage.shadowRoot && stage.shadowRoot.querySelector('.root');
      if (!root || !root.children.length || !root.innerText.trim()) { add('error', 'empty probe: ' + name(stage)); continue; }
      const box = root.getBoundingClientRect();
      for (const el of root.querySelectorAll('*:not(style)')) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own) continue;
        const e = el.getBoundingClientRect();
        if (e.width === 0) continue;
        if (e.right > box.right + 2 || e.bottom > box.bottom + 2 || e.left < box.left - 2 || e.top < box.top - 2) {
          add('error', 'text is cut off in a probe (' + stage.closest('article').id + ', ' + stage.dataset.probe + '): "' + el.textContent.trim().slice(0, 40) + '"');
          break;
        }
      }
    } else if (!stage.querySelector('.pt')) add('error', 'a map has no points: ' + name(stage));
  }

  for (const plot of document.querySelectorAll('.plot')) {
    const box = plot.getBoundingClientRect();
    const labelled = [...plot.querySelectorAll('.pt-label')].filter((l) => getComputedStyle(l).display !== 'none');
    const marks = labelled.length ? labelled : [...plot.querySelectorAll('.pt-dot')];
    const rects = marks.map((el) => ({ el, r: el.getBoundingClientRect() }));
    const where = (plot.closest('[id]') || plot).id;
    for (const { el, r } of rects) {
      if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) add('error', 'map ' + where + ': "' + el.textContent.trim() + '" leaves the map');
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      if (hits(rects[i].r, rects[j].r)) add('error', 'map ' + where + ': "' + rects[i].el.textContent.trim() + '" and "' + rects[j].el.textContent.trim() + '" overlap');
    }
    if (labelled.length) {
      const dots = [...plot.querySelectorAll('.pt-dot')].map((d) => d.getBoundingClientRect());
      rects.forEach(({ el, r }, i) => dots.forEach((d, j) => { if (i !== j && hits(r, d)) add('error', 'map ' + where + ': "' + el.textContent.trim() + '" covers another dot'); }));
    }
  }

  let tiny = 0;
  for (const el of document.querySelectorAll('main *, .side *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 10) { if (tiny++ < 4) add('error', 'text smaller than 10px (' + size + 'px): ' + name(el)); }
  }
  if (!document.querySelector('meta[name=robots][content*=noindex]')) add('error', 'the page has no noindex');
  if (!document.querySelector('[data-nav-link][aria-current]')) add('warn', 'no section is marked current in the sidebar');
  let text = document.body.innerText;
  for (const el of document.querySelectorAll('[data-probe]')) if (el.shadowRoot) text += ' ' + el.shadowRoot.textContent;
  return { findings: out, text, height: document.documentElement.scrollHeight };
})()`;

const scrollTo = (y: number) =>
  `(async () => { window.scrollTo(0, ${y}); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 90))); return scrollY; })()`;

function serve(dist: string) {
  return Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith(SUBPATH)) return new Response('Outside the sub-path', { status: 404 });
      const relative = normalize(decodeURIComponent(pathname.slice(SUBPATH.length)) || 'index.html');
      if (relative.startsWith('..')) return new Response('Bad path', { status: 400 });
      const file = join(dist, relative);
      if (!existsSync(file)) return new Response('Not found', { status: 404 });
      return new Response(Bun.file(file), {
        headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' },
      });
    },
  });
}

async function magick(argv: string[]): Promise<void> {
  const result = await exec(['magick', ...argv], { timeout: 120_000 });
  if (!result.ok) throw new Error(`magick failed: ${result.stderr.trim().slice(0, 300)}`);
}

interface SectionBox {
  id: string;
  top: number;
  height: number;
}

async function reviewView(
  view: (typeof VIEWS)[number],
  url: string,
  outDir: string,
  run: string,
  forbidden: string[],
  shots: boolean,
): Promise<{ findings: Finding[]; files: string[] }> {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], message: string) => findings.push({ level, view: view.width, message });
  const dir = join(outDir, String(view.width));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, '.tmp'), { recursive: true });

  const open = async (name: string) => {
    const session = new Session(`br-${run}-${name}`);
    const opened = await session.run(['open', url], { timeout: 40_000 });
    if (!opened.ok) throw new Error(`could not open ${url}: ${opened.stderr.trim()}`);
    await session.run(['set', 'viewport', String(view.width), String(view.height)]);
    return { session, sections: await session.eval<SectionBox[]>(PREPARE) };
  };

  const main = await open(`review-${view.width}-a`);
  const checks = await main.session.eval<{ findings: Omit<Finding, 'view'>[]; text: string; height: number }>(CHECKS);
  for (const f of checks.findings) add(f.level, f.message);
  for (const word of findForbidden(checks.text, forbidden)) add('error', `forbidden word "${word}" is on the page`);
  const errors = await main.session.json<{ errors: { message?: string; text?: string }[] }>(['errors']);
  for (const e of errors?.errors ?? [])
    add('error', `page error: ${(e.message ?? e.text ?? JSON.stringify(e)).slice(0, 200)}`);
  const logs = await main.session.json<{ messages: { type?: string; text?: string }[] }>(['console']);
  for (const m of logs?.messages ?? []) {
    if (m.type === 'error') add('error', `console error: ${(m.text ?? '').slice(0, 200)}`);
  }

  const files: string[] = [];
  if (shots) {
    // Every section is cut into screens; a few screens make one file that stays readable.
    const jobs: { file: string; ys: number[]; end: number }[] = [];
    main.sections.forEach((section, index) => {
      const count = Math.max(1, Math.ceil(section.height / view.height));
      const ys = Array.from({ length: count }, (_, i) => section.top + i * view.height);
      const end = section.top + section.height;
      for (let i = 0; i < ys.length; i += view.perFile) {
        const part = ys.length > view.perFile ? `-${Math.floor(i / view.perFile) + 1}` : '';
        jobs.push({
          file: join(dir, `${String(index).padStart(2, '0')}-${section.id}${part}.jpg`),
          ys: ys.slice(i, i + view.perFile),
          end,
        });
      }
    });
    const second = await open(`review-${view.width}-b`);
    const sessions = [main.session, second.session];
    let next = 0;
    await Promise.all(
      sessions.map(async (session, worker) => {
        while (next < jobs.length) {
          const job = jobs[next++] as (typeof jobs)[number];
          const parts: string[] = [];
          for (const [i, y] of job.ys.entries()) {
            const actual = await session.eval<number>(scrollTo(y));
            const png = join(dir, '.tmp', `${worker}-${next}-${i}.png`);
            await session.run(['screenshot', png]);
            if (!existsSync(png)) continue;
            // At the end of the page the window cannot scroll far enough: keep only the new part.
            const skip = Math.max(0, Math.round(y - actual));
            // The last screen of a section stops where the section ends.
            const keep = Math.min(view.height - skip, Math.max(80, job.end - y));
            const whole = skip === 0 && keep >= view.height;
            parts.push('(', png, ...(whole ? [] : ['-crop', `${view.width}x${keep}+0+${skip}`, '+repage']), ')');
          }
          if (parts.length) await magick([...parts, '-append', '-quality', '84', job.file]);
        }
      }),
    );
    await second.session.close();
    files.push(...jobs.map((j) => j.file).filter((f) => existsSync(f)));
    // An overview to skim: every file as a thumbnail, in reading order.
    const columns = view.width > 1000 ? 6 : 10;
    const thumb = view.width > 1000 ? 320 : 190;
    const rows: string[] = [];
    for (let i = 0; i < files.length; i += columns) {
      rows.push(
        '(',
        ...files
          .slice(i, i + columns)
          .flatMap((f) => ['(', f, '-resize', `${thumb}x`, '-bordercolor', '#999', '-border', '1', ')']),
        '-background',
        '#DDD',
        '+append',
        ')',
      );
    }
    const overview = join(dir, 'overview.jpg');
    // Larger sheets of about six sections each: readable where the overview of a long study is not.
    const wide = view.width > 1000;
    const perRow = wide ? 5 : 8;
    const cell = wide ? 400 : 250;
    const sheets = sheetGroups(files).map((group, index) => ({
      file: join(dir, `sheet-${index + 1}.jpg`),
      argv: Array.from({ length: Math.ceil(group.length / perRow) }, (_, row) => [
        '(',
        ...group
          .slice(row * perRow, (row + 1) * perRow)
          .flatMap((f) => ['(', f, '-resize', `${cell}x`, '-bordercolor', '#999', '-border', '1', ')']),
        '-background',
        '#DDD',
        '+append',
        ')',
      ]).flat(),
    }));
    await Promise.all([
      magick([...rows, '-background', '#DDD', '-append', '-quality', '80', overview]),
      ...sheets.map((sheet) => magick([...sheet.argv, '-background', '#DDD', '-append', '-quality', '82', sheet.file])),
    ]);
    for (const name of readdirSync(dir)) {
      if (/^sheet-\d+\.jpg$/.test(name) && !sheets.some((sheet) => sheet.file.endsWith(`/${name}`)))
        rmSync(join(dir, name));
    }
    files.unshift(overview, ...sheets.map((sheet) => sheet.file));
  }
  await main.session.close();
  rmSync(join(dir, '.tmp'), { recursive: true, force: true });
  return { findings, files };
}

async function shootShare(base: string, dist: string, run: string): Promise<boolean> {
  const session = new Session(`br-${run}-share`);
  try {
    await session.run(['open', `${base}share.html`]);
    await session.run(['set', 'viewport', '1200', '630']);
    await session.eval('document.fonts.ready.then(() => true)');
    const png = join(dist, '.share.png');
    await session.run(['screenshot', png]);
    if (!existsSync(png)) return false;
    await magick([png, '-quality', '86', join(dist, 'share.jpg')]);
    rmSync(png);
    return true;
  } finally {
    await session.close();
  }
}

closeOnExit();
const started = performance.now();
const { positionals, values } = args({ out: 'string', only: 'string', 'no-shots': 'boolean' });
const loaded = await loadContent(positionals[0] ?? '.');
const dist = resolve(values.out ?? join(loaded.dir, 'dist'));
if (!existsSync(join(dist, 'index.html'))) throw new Error(`No built site in ${dist}: run build.ts first`);

const findings: Finding[] = [];
const html = readFileSync(join(dist, 'index.html'), 'utf8');
for (const match of html.matchAll(/\s(?:src|href|srcset)="(\/[^"]*)"/g)) {
  findings.push({ level: 'error', view: 0, message: `absolute URL breaks a sub-path deploy: ${match[1]}` });
}
const forbidden = loaded.content.rules?.forbidden ?? [];
for (const word of findForbidden(html, forbidden)) {
  findings.push({ level: 'error', view: 0, message: `forbidden word "${word}" is in the HTML source` });
}

const server = serve(dist);
const base = `http://localhost:${server.port}${SUBPATH}`;
const run = runId();
const reviewDir = join(loaded.dir, 'review');
const views = VIEWS.filter((v) => !values.only || String(v.width) === values.only);
let files: string[] = [];
try {
  const [share, ...results] = await Promise.all([
    shootShare(base, dist, run),
    ...views.map((view) => reviewView(view, base, reviewDir, run, forbidden, !values['no-shots'])),
  ]);
  if (!share) findings.push({ level: 'error', view: 0, message: 'the share image could not be made' });
  for (const result of results) {
    findings.push(...result.findings);
    files.push(...result.files);
  }
} finally {
  await closeAll();
  server.stop(true);
}
// The page links the share image only once it exists.
buildSite(loaded.content, loaded.dir, dist);

const isSheet = (f: string) => /\/(?:overview|sheet-\d+)\.jpg$/.test(f);
files = files.filter(isSheet).concat(files.filter((f) => !isSheet(f)));
const unique = [...new Map(findings.map((f) => [`${f.view}${f.message}`, f])).values()];
const errors = unique.filter((f) => f.level === 'error');
for (const f of unique)
  console.log(`${f.level === 'error' ? 'ERROR' : 'warn '}  ${f.view ? `${f.view}px` : 'build'}: ${f.message}`);
mkdirSync(reviewDir, { recursive: true });
writeFileSync(join(reviewDir, 'report.json'), `${JSON.stringify({ findings: unique, files }, null, 2)}\n`);
console.log(
  `\n${errors.length} error${errors.length === 1 ? '' : 's'}, ${unique.length - errors.length} warning${unique.length - errors.length === 1 ? '' : 's'} at ${views.map((v) => v.width).join(' and ')} px in ${Math.round((performance.now() - started) / 1000)}s.`,
);
if (files.length) {
  console.log(
    `Look at the overviews first, then at the sheets (about six sections each), then at any section up close:\n${files.filter(isSheet).join('\n')}`,
  );
  console.log(`${files.filter((f) => !isSheet(f)).length} section screenshots in ${reviewDir}/<width>/`);
}
if (errors.length) process.exit(1);
