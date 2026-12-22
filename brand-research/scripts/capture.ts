/**
 * Captures the sites of a list of brands: first screen, the next two screens, the full page, the hero
 * text, title and meta, computed fonts, button colours, the dominant palette and the logo.
 *
 *   bun capture.ts <content-dir> [--only id,id] [--list capture.json] [--concurrency 4]
 *
 * Reads <content-dir>/capture.json:
 *   [{ "id": "halvorn", "name": "Halvorn", "url": "https://…", "pages": [{ "id": "pricing", "url": "https://…" }] }]
 * Writes <content-dir>/captures/<id>/ and captures/report.json. Exits 2 when any brand failed.
 *
 * A bot wall, a login or a blank page is reported, never worked around and never saved as a good shot.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeAll, closeOnExit, runId, Session, sleep } from './lib/browser.ts';
import { args, pool } from './lib/cli.ts';
import { classify, isEmptyPanel, isFlat, type PageFacts } from './lib/detect.ts';
import { HEADLINE, headlineCrop, pickHeadline, type TextBlock } from './lib/headline.ts';
import { deviation, type PaletteColor, palette, size, toWebp } from './lib/images.ts';
import { CLEAR, CONSENT, consentInSnapshot, type SnapshotRef } from './lib/overlays.ts';
import { EXTRACT, FACTS, MEDIA, SCROLL_THROUGH, scrollTo } from './lib/page-scripts.ts';

const VIEW = { width: 1440, height: 900 };
/** WebP cannot be taller than 16383 px; a longer page is cut here and reported. */
const FULL_LIMIT = 12_000;

interface Target {
  id: string;
  name: string;
  url: string;
  pages?: { id: string; url: string }[];
}

export interface CaptureData {
  id: string;
  name: string;
  url: string;
  finalUrl?: string;
  capturedAt: string;
  status: 'ok' | 'warn' | 'failed';
  problems: string[];
  files: Record<string, string>;
  seconds: number;
  cookies?: string;
  /** Widgets hidden for the pictures: chat launchers, captcha badges, toasts, consent buttons. */
  hidden?: string[];
  pageHeight?: number;
  page?: unknown;
  palette?: PaletteColor[];
  pages?: Record<string, { url: string; status: 'ok' | 'failed'; problem?: string }>;
}

type Facts = PageFacts & { url: string; height: number };

interface Panel {
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ready: boolean;
}

async function openPage(session: Session, url: string): Promise<{ facts?: Facts; problem?: string }> {
  const opened = await session.run(['open', url], { timeout: 45_000 });
  if (!opened.ok)
    return { problem: `could not open: ${(opened.stderr || opened.stdout).trim().split('\n')[0]?.slice(0, 160)}` };
  await session.run(['set', 'viewport', String(VIEW.width), String(VIEW.height)]);
  await session.run(['wait', '--load', 'networkidle'], { timeout: 8_000 });
  let facts = await session.eval<Facts>(FACTS);
  let verdict = classify(facts);
  // A script-rendered page or an automatic check may need a moment. Wait once, then take it as it is.
  if (verdict.kind !== 'ok') {
    await sleep(4_000);
    facts = await session.eval<Facts>(FACTS);
    verdict = classify(facts);
  }
  return verdict.kind === 'ok' ? { facts } : { facts, problem: verdict.reason };
}

/** A consent dialog as the accessibility tree shows it: this also sees into sealed shadow roots. */
async function snapshotConsent(session: Session) {
  const snap = await session.json<{ refs?: Record<string, SnapshotRef> }>(['snapshot', '-i']);
  return snap?.refs ? consentInSnapshot(snap.refs) : undefined;
}

/**
 * Presses the accepting button of a consent dialog, as a visitor would. `deep` also asks the
 * accessibility tree, for dialogs the page script cannot reach.
 */
async function dismissCookies(session: Session, deep = false): Promise<string> {
  const first = await session.eval<{ action: string; label: string }>(CONSENT);
  if (first.action === 'accepted') {
    await sleep(600);
    return `accepted: ${first.label}`;
  }
  if (!deep && first.action !== 'sealed') return '';
  const seen = await snapshotConsent(session);
  if (!seen?.accept) return '';
  const clicked = await session.run(['click', `@${seen.accept}`], { timeout: 8_000 });
  if (!clicked.ok) return '';
  await sleep(700);
  return 'accepted: via the accessibility tree';
}

interface Cleared {
  hidden: string[];
  consent: string;
  cover: { share: number; what: string };
}

/**
 * Right before a shot: answers a consent dialog that appeared late, hides chat, badge, toast and
 * consent-button widgets, and notes what still covers the page.
 */
async function clearForShot(session: Session, data: CaptureData, screen: string): Promise<void> {
  let cleared = await session.eval<Cleared>(CLEAR);
  if (cleared.consent) {
    const again = await dismissCookies(session, true);
    if (again) data.cookies ??= again;
    cleared = await session.eval<Cleared>(CLEAR);
  }
  if (cleared.hidden.length) data.hidden = [...new Set([...(data.hidden ?? []), ...cleared.hidden])].slice(0, 20);
  const note = (problem: string) => {
    if (!data.problems.some((p) => p.startsWith(problem.slice(0, 40)))) data.problems.push(problem);
  };
  if (cleared.consent)
    note(`a cookie dialog is still visible on ${screen} ("${cleared.consent}"): retake or use another source`);
  if (cleared.cover.share > 0.12)
    note(
      `a fixed layer covers ${Math.round(cleared.cover.share * 100)}% of ${screen} ("${cleared.cover.what}"): check the shot`,
    );
}

async function shoot(session: Session, png: string, full = false): Promise<boolean> {
  const result = await session.run(['screenshot', ...(full ? ['--full'] : []), png], { timeout: 40_000 });
  return result.ok && existsSync(png);
}

async function saveLogo(
  logo: { kind: string; svg?: string; src?: string } | null,
  dir: string,
): Promise<string | undefined> {
  if (!logo) return undefined;
  if (logo.kind === 'svg' && logo.svg) {
    writeFileSync(join(dir, 'logo.svg'), logo.svg);
    return 'logo.svg';
  }
  if (!logo.src || !/^https?:/.test(logo.src)) return undefined;
  try {
    const response = await fetch(logo.src, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return undefined;
    const type = response.headers.get('content-type') ?? '';
    const ext = type.includes('svg')
      ? 'svg'
      : type.includes('png')
        ? 'png'
        : type.includes('webp')
          ? 'webp'
          : type.includes('jpeg')
            ? 'jpg'
            : '';
    if (!ext) return undefined;
    writeFileSync(join(dir, `logo.${ext}`), new Uint8Array(await response.arrayBuffer()));
    return `logo.${ext}`;
  } catch {
    return undefined;
  }
}

async function captureExtra(
  session: Session,
  page: { id: string; url: string },
  dir: string,
  tmp: string,
  data: CaptureData,
) {
  const { problem } = await openPage(session, page.url);
  data.pages ??= {};
  if (problem) {
    data.pages[page.id] = { url: page.url, status: 'failed', problem };
    data.problems.push(`page "${page.id}": ${problem}`);
    return;
  }
  await dismissCookies(session);
  await session.eval(SCROLL_THROUGH);
  await dismissCookies(session, true);
  await session.eval(MEDIA);
  await clearForShot(session, data, `page "${page.id}"`);
  const png = join(tmp, `${page.id}.png`);
  const fullPng = join(tmp, `${page.id}-full.png`);
  if (!(await shoot(session, png))) {
    data.pages[page.id] = { url: page.url, status: 'failed', problem: 'screenshot failed' };
    data.problems.push(`page "${page.id}": screenshot failed`);
    return;
  }
  await toWebp(png, join(dir, `${page.id}.webp`));
  await toWebp(png, join(dir, `${page.id}-720.webp`), { width: 720, quality: 74 });
  data.files[page.id] = `${page.id}.webp`;
  if (await shoot(session, fullPng, true)) {
    const dims = await size(fullPng);
    await toWebp(fullPng, join(dir, `${page.id}-full.webp`), {
      quality: 70,
      crop: { width: dims.width, height: Math.min(dims.height, FULL_LIMIT) },
    });
    data.files[`${page.id}-full`] = `${page.id}-full.webp`;
  }
  data.pages[page.id] = { url: page.url, status: 'ok' };
}

async function captureBrand(target: Target, root: string, run: string): Promise<CaptureData> {
  const started = performance.now();
  const dir = join(root, target.id);
  const tmp = join(dir, '.tmp');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const data: CaptureData = {
    id: target.id,
    name: target.name,
    url: target.url,
    capturedAt: new Date().toISOString(),
    status: 'ok',
    problems: [],
    files: {},
    seconds: 0,
  };
  const session = new Session(`br-${run}-${target.id}`);
  const fail = (problem: string) => {
    data.status = 'failed';
    data.problems.unshift(problem);
  };
  try {
    const { facts, problem } = await openPage(session, target.url);
    data.finalUrl = facts?.url;
    if (problem) {
      fail(problem);
      // Keep what the browser saw for diagnosis, under a name no page will use.
      const png = join(tmp, 'problem.png');
      if (await shoot(session, png)) {
        await toWebp(png, join(dir, 'problem.webp'), { width: 720, quality: 60 });
        data.files.problem = 'problem.webp';
      }
      return data;
    }
    if (facts && new URL(facts.url).host.replace(/^www\./, '') !== new URL(target.url).host.replace(/^www\./, '')) {
      data.problems.push(`redirected to another host: ${facts.url}`);
    }

    let cookies = await dismissCookies(session);
    const scrolled = await session.eval<{ height: number }>(SCROLL_THROUGH);
    data.pageHeight = scrolled.height;
    // Banners often appear only after a delay or the first scroll.
    cookies ||= await dismissCookies(session, true);
    if (cookies) data.cookies = cookies;
    await session.eval(scrollTo(0));

    const media = await session.eval<Panel[]>(MEDIA);
    await clearForShot(session, data, 'the first screen');
    // What the page script cannot see, the accessibility tree can: a last check before the shots.
    const left = await snapshotConsent(session);
    if (left && !data.hidden?.some((h) => h.startsWith('consent: sealed'))) {
      if (left.accept) await session.run(['click', `@${left.accept}`], { timeout: 8_000 });
      await sleep(700);
      if (await snapshotConsent(session))
        data.problems.push(`a cookie dialog is still visible ("${left.name}"): retake or use another source`);
      else data.cookies ??= 'accepted: via the accessibility tree';
    }
    // The headline is measured at the moment of the shot: animated heroes move.
    const headline = await session.eval<{ blocks: (TextBlock & { font: unknown })[]; vw: number; vh: number }>(
      HEADLINE,
    );

    const first = join(tmp, 'first.png');
    if (!(await shoot(session, first))) {
      fail('screenshot of the first screen failed');
      return data;
    }
    if (isFlat(await deviation(first))) {
      fail('the first screen is one flat colour: the page did not render');
      await toWebp(first, join(dir, 'problem.webp'), { width: 720, quality: 60 });
      data.files.problem = 'problem.webp';
      return data;
    }

    // A film may stand on a blank frame, a canvas may still be drawing: look again for a few seconds.
    const emptyPanel = async () => {
      for (const panel of media) {
        const [dev, colors] = await Promise.all([deviation(first, panel), palette(first, 6, panel)]);
        if (isEmptyPanel(panel.kind, dev, colors[0]?.share ?? 0)) return panel;
      }
      return undefined;
    };
    let empty = await emptyPanel();
    for (let attempt = 0; empty && attempt < 4; attempt++) {
      await sleep(1_100);
      if (!(await shoot(session, first))) break;
      empty = await emptyPanel();
    }
    if (empty) {
      data.problems.push(
        `the ${empty.kind} panel of the first screen (${empty.width}x${empty.height}) is an empty box: it did not paint. Retake, or say so`,
      );
    } else {
      const late = media.find((p) => !p.ready);
      if (late) data.problems.push(`a ${late.kind} of the first screen had not loaded after the wait: check the shot`);
    }

    const page = await session.eval<
      Record<string, unknown> & {
        hero?: unknown;
        sub?: unknown;
        fonts?: Record<string, unknown>;
        logo?: { kind: string; svg?: string; src?: string } | null;
      }
    >(EXTRACT);
    const pick = pickHeadline(headline.blocks, headline.vw, headline.vh);
    const fontOf = (b?: TextBlock) =>
      headline.blocks.find((x) => x.size === b?.size && x.family === b?.family && x.weight === b?.weight)?.font ?? null;
    const crop = pick.block ? headlineCrop(pick.block, VIEW.width, VIEW.height) : undefined;
    page.hero = pick.block
      ? {
          text: pick.block.text,
          tag: pick.block.tag,
          font: fontOf(pick.block),
          rect: crop,
          ...(pick.unsure ? { unsure: pick.unsure } : {}),
        }
      : null;
    const below = pick.block
      ? headline.blocks
          .filter(
            (b) => !b.chrome && b.size < (pick.block?.size ?? 0) && b.y >= (pick.block?.y ?? 0) && b.text.length > 30,
          )
          .sort((a, b) => a.y - b.y)[0]
      : undefined;
    page.sub = below ? { text: below.text, font: below.font } : null;
    if (page.fonts) page.fonts.heading = fontOf(pick.block);

    const screens: [name: string, png: string][] = [['first', first]];
    for (const [index, name] of [
      [1, 'screen-2'],
      [2, 'screen-3'],
    ] as const) {
      if (scrolled.height < VIEW.height * (index + 0.5)) break;
      await session.eval(scrollTo(VIEW.height * index));
      await clearForShot(session, data, name.replace('screen-', 'screen '));
      const png = join(tmp, `${name}.png`);
      if (await shoot(session, png)) screens.push([name, png]);
    }
    if (screens.length < 3)
      data.problems.push(`the page is short: ${screens.length} screen${screens.length === 1 ? '' : 's'} captured`);
    await session.eval(scrollTo(0));
    await clearForShot(session, data, 'the full page');
    const fullPng = join(tmp, 'full.png');
    const hasFull = await shoot(session, fullPng, true);

    const jobs: Promise<void>[] = [];
    for (const [name, png] of screens) {
      jobs.push(
        toWebp(png, join(dir, `${name}.webp`)),
        toWebp(png, join(dir, `${name}-720.webp`), { width: 720, quality: 74 }),
      );
      data.files[name] = `${name}.webp`;
    }
    if (hasFull) {
      const dims = await size(fullPng);
      if (dims.height > FULL_LIMIT) data.problems.push(`full page is ${dims.height}px tall, cut at ${FULL_LIMIT}px`);
      jobs.push(
        toWebp(fullPng, join(dir, 'full.webp'), {
          quality: 70,
          crop: { width: dims.width, height: Math.min(dims.height, FULL_LIMIT) },
        }),
      );
      data.files.full = 'full.webp';
    } else {
      data.problems.push('full-page screenshot failed');
    }
    if (crop && !pick.unsure && crop.width > 40 && crop.height > 12) {
      jobs.push(toWebp(first, join(dir, 'headline.webp'), { crop, quality: 82 }));
      data.files.headline = 'headline.webp';
    } else {
      data.problems.push(
        `no headline specimen: ${pick.unsure ?? 'no headline found'}. Crop one by hand or leave the specimen out`,
      );
    }
    jobs.push(
      palette(first).then((colors) => {
        data.palette = colors;
      }),
    );
    await Promise.all(jobs);

    const logo = await saveLogo(page.logo ?? null, dir);
    if (logo) data.files.logo = logo;
    else data.problems.push('logo not found: take it from the press kit or crop it from the first screen');
    if (page.logo?.svg) page.logo.svg = '(saved as logo.svg)';
    data.page = page;

    for (const extra of target.pages ?? []) await captureExtra(session, extra, dir, tmp, data);
    if (data.problems.length) data.status = 'warn';
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    await session.close();
    rmSync(tmp, { recursive: true, force: true });
    data.seconds = Math.round((performance.now() - started) / 100) / 10;
    writeFileSync(join(dir, 'data.json'), `${JSON.stringify(data, null, 2)}\n`);
  }
  return data;
}

function readTargets(file: string): Target[] {
  if (!existsSync(file)) throw new Error(`No list of brands at ${file}. See the header of capture.ts for the format.`);
  const list = JSON.parse(readFileSync(file, 'utf8')) as Target[];
  for (const t of list) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(t.id ?? ''))
      throw new Error(`Bad id "${t.id}": lowercase latin, digits and dashes`);
    if (!/^https?:\/\//.test(t.url ?? '')) throw new Error(`${t.id}: url must start with http(s)://`);
    t.name ??= t.id;
  }
  return list;
}

if (import.meta.main) {
  closeOnExit();
  const started = performance.now();
  const { positionals, values } = args({ only: 'string', list: 'string', concurrency: 'string' });
  const dir = resolve(positionals[0] ?? '.');
  const only = values.only?.split(',').map((s) => s.trim());
  const targets = readTargets(resolve(values.list ?? join(dir, 'capture.json'))).filter(
    (t) => !only || only.includes(t.id),
  );
  if (!targets.length) throw new Error('Nothing to capture');
  const root = join(dir, 'captures');
  mkdirSync(root, { recursive: true });
  const run = runId();
  console.log(`Capturing ${targets.length} site${targets.length === 1 ? '' : 's'} at ${VIEW.width}x${VIEW.height}…`);
  const results = await pool(targets, Number(values.concurrency ?? 4), async (target) => {
    const data = await captureBrand(target, root, run);
    const mark = data.status === 'ok' ? 'ok    ' : data.status === 'warn' ? 'check ' : 'FAILED';
    console.log(`${mark} ${data.id.padEnd(22)} ${String(data.seconds).padStart(5)}s  ${data.problems.join('; ')}`);
    return data;
  });
  await closeAll();

  const reportFile = join(root, 'report.json');
  const previous: CaptureData[] = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')).brands : [];
  const merged = [...previous.filter((p) => !results.some((r) => r.id === p.id)), ...results].map(
    ({ id, name, url, status, problems, capturedAt, files }) => ({
      id,
      name,
      url,
      status,
      problems,
      capturedAt,
      files,
    }),
  );
  writeFileSync(reportFile, `${JSON.stringify({ brands: merged }, null, 2)}\n`);

  const failed = results.filter((r) => r.status === 'failed');
  console.log(
    `\n${results.length - failed.length} of ${results.length} captured in ${Math.round((performance.now() - started) / 1000)}s. Report: ${reportFile}`,
  );
  if (failed.length) {
    console.log(
      `Failed: ${failed.map((f) => f.id).join(', ')}. Do not work around a bot wall or a login: use another public source`,
    );
    console.log('(a press kit, the studio case, a web archive) and say so in the sources.');
    process.exit(2);
  }
}
