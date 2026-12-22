import { describe, expect, test } from 'bun:test';
import example from '../../example/content.ts';
import { checkContent, collectTexts, type Files, findForbidden, strayLatin } from './check.ts';
import type { Research } from './types.ts';

const files = (read: Record<string, string> = {}, missing: string[] = []): Files => ({
  exists: (path) => !missing.includes(path),
  read: (path) => read[path] ?? '<div>probe</div>',
});

/** A deep copy of the example to break in one place. */
function broken(change: (content: Research) => void): Research {
  const copy = structuredClone(example);
  change(copy);
  return copy;
}

const section = <T extends Research['sections'][number]['type']>(content: Research, type: T) =>
  content.sections.find((s) => s.type === type) as Extract<Research['sections'][number], { type: T }>;

const messages = (content: Research, f = files()) => checkContent(content, f).map((i) => `${i.level}: ${i.message}`);

describe('checkContent', () => {
  test('the example is clean', () => {
    expect(checkContent(example, files())).toEqual([]);
  });

  test('reports a wrong shape with its path and stops there', () => {
    const issues = checkContent(
      broken((c) => {
        (c.meta as { lang: string }).lang = 'de';
        (c.brands[0] as { color: string }).color = 'green';
      }),
      files(),
    );
    expect(issues.map((i) => i.path)).toEqual(['meta.lang', 'brands[0].color']);
  });

  test('reports unknown fields as typos', () => {
    const issues = checkContent(
      broken((c) => {
        (c.meta as unknown as Record<string, string>).titel = 'x';
      }),
      files(),
    );
    expect(issues[0]?.message).toContain('not a known field');
  });

  test('reports a missing image', () => {
    const out = messages(example, files({}, ['captures/halvorn/first.webp']));
    expect(out.some((m) => m.includes('image not found: captures/halvorn/first.webp'))).toBe(true);
  });

  test('a rebrand needs a source, and confirmed authorship needs a strong one', () => {
    const noSource = messages(
      broken((c) => {
        const item = section(c, 'rebrands').items[0];
        if (item) item.sources = [];
      }),
    );
    expect(noSource.some((m) => m.includes('has no source'))).toBe(true);
    const weak = messages(
      broken((c) => {
        const item = section(c, 'rebrands').items[0];
        if (item) item.sources = ['quillfarm-in'];
      }),
    );
    expect(weak.some((m) => m.includes('marked confirmed without'))).toBe(true);
  });

  test('a conclusion must link to an anchor that exists', () => {
    const out = messages(
      broken((c) => {
        const first = section(c, 'intro').conclusions[0];
        if (first) first.to = 'nowhere';
      }),
    );
    expect(out.some((m) => m.includes('"nowhere" is not an anchor'))).toBe(true);
  });

  test('colliding map points are an error', () => {
    const out = messages(
      broken((c) => {
        const points = section(c, 'maps').maps[0]?.points;
        if (points?.[0] && points[1]) Object.assign(points[1], { x: points[0].x, y: points[0].y });
      }),
    );
    expect(out.some((m) => m.startsWith('error') && m.includes('collide on the map'))).toBe(true);
    expect(out.some((m) => m.includes('touch on a phone'))).toBe(true);
  });

  test('exactly one direction is recommended', () => {
    const out = messages(
      broken((c) => {
        for (const d of section(c, 'directions').items) d.recommended = true;
      }),
    );
    expect(out.some((m) => m.includes('3 directions are recommended'))).toBe(true);
  });

  test('low contrast in the theme and in a direction is an error', () => {
    const out = messages(
      broken((c) => {
        c.theme = { colors: { muted: '#C8C4BC' } };
        const palette = section(c, 'directions').items[0]?.palette;
        const ink = palette?.find((p) => p.role === 'ink');
        if (ink) ink.hex = '#9A9A9A';
      }),
    );
    expect(out.some((m) => m.includes('muted on background'))).toBe(true);
    expect(out.some((m) => m.includes('ink on paper'))).toBe(true);
  });

  test('a forbidden word is found in text, in a probe file and in a file name', () => {
    const base = broken((c) => {
      c.rules = { forbidden: ['Verdant Systems', 'halvorn'] };
      const first = section(c, 'brief').facts[0];
      if (first) first.text = 'Made by verdant systems for small growers.';
    });
    const out = messages(base, files({ 'probes/ledger-hero.html': '<p>Verdant Systems</p>' }));
    expect(out.filter((m) => m.includes('forbidden word "Verdant Systems"')).length).toBe(2);
    expect(out.some((m) => m.includes('forbidden word "halvorn"'))).toBe(true);
  });

  test('a probe with a script or a remote URL is refused', () => {
    const out = messages(
      example,
      files({ 'probes/ledger-hero.html': '<script>alert(1)</script><img src="https://cdn.example/x.png">' }),
    );
    expect(out.some((m) => m.includes('contains a <script>'))).toBe(true);
    expect(out.some((m) => m.includes('loads a remote URL'))).toBe(true);
  });

  test('filler, topic titles and a missing "so what" are warnings', () => {
    const out = messages(
      broken((c) => {
        const block = section(c, 'findings').blocks[0];
        if (!block) return;
        block.title = 'Typography';
        block.text = 'A seamless and robust system.';
        block.soWhat = undefined;
      }),
    );
    expect(out).toContain('warn: "Typography" is a topic, not a claim');
    expect(out.some((m) => m.startsWith('warn: filler "seamless"'))).toBe(true);
    expect(out.some((m) => m.includes('does not say what it means for Tendril'))).toBe(true);
  });

  test('Cyrillic in an English text is flagged, a quoted headline is not', () => {
    const out = messages(
      broken((c) => {
        const first = section(c, 'brief').facts[0];
        if (first) first.text = 'Контроллер для теплиц.';
        const visual = c.sections
          .flatMap((s) => (s.type === 'findings' ? s.blocks : []))
          .find((b) => b.visual?.kind === 'quotes')?.visual;
        if (visual?.kind === 'quotes' && visual.groups[0]?.items[0]) visual.groups[0].items[0].text = 'Умный климат';
      }),
    );
    expect(out.filter((m) => m.includes('Cyrillic in an English text')).length).toBe(1);
  });
});

test('collectTexts marks names, quotes and probe copy as foreign', () => {
  const texts = collectTexts(example);
  const at = (path: string) => texts.find((t) => t.path === path);
  expect(at('meta.brand')?.foreign).toBe(true);
  expect(at('meta.description')?.foreign).toBe(false);
  expect(at('brands[0].name')?.foreign).toBe(true);
  expect(at('brands[0].why')?.foreign).toBe(false);
  expect(texts.some((t) => t.path.endsWith('.hex') || t.path.endsWith('.url'))).toBe(false);
  expect(texts.filter((t) => t.path.includes('.probes[')).every((t) => t.foreign)).toBe(true);
});

test('findForbidden matches whole words in any case', () => {
  expect(findForbidden('Built by ACME labs', ['acme'])).toEqual(['acme']);
  expect(findForbidden('A placme test', ['acme'])).toEqual([]);
  expect(findForbidden('Сделано для Ромашки', ['ромашк'])).toEqual(['ромашк']);
});

test('strayLatin ignores allowed names', () => {
  const allowed = new Set(['tendril', 'hex']);
  expect(strayLatin('Tendril берёт HEX из стилей', allowed)).toEqual([]);
  expect(strayLatin('Это seamless platform для growers', allowed)).toEqual(['seamless', 'platform', 'growers']);
});

describe('probe images', () => {
  const label = '<style>.w{background:url(images/wall.webp)}</style><div class="w"><img src="images/extra.webp"></div>';

  test('a bespoke probe with a missing local image is an error', () => {
    const out = messages(example, files({ 'probes/ledger-label.html': label }, ['images/extra.webp']));
    expect(out).toContain('error: probes/ledger-label.html: image not found: images/extra.webp');
  });

  test('a remote image in a bespoke probe is an error', () => {
    const out = messages(example, files({ 'probes/ledger-label.html': '<img src="https://cdn.example/a.jpg">' }));
    expect(out.some((m) => m.startsWith('error: probes/ledger-label.html loads a remote URL'))).toBe(true);
  });

  test('a photo without a credit is a warning, a missing one an error', () => {
    const content = broken((c) => {
      const hero = section(c, 'directions')
        .items.flatMap((d) => d.probes)
        .find((p) => p.kind === 'hero' && p.image);
      if (hero?.kind === 'hero') {
        hero.credit = undefined;
        hero.image = 'images/none.webp';
      }
    });
    const out = messages(content, files({}, ['images/none.webp']));
    expect(out).toContain('warn: a probe with a photo needs a credit (author and licence)');
    expect(out.some((m) => m.includes('image not found: images/none.webp'))).toBe(true);
  });
});
