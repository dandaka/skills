import { expect, test } from 'bun:test';
import { probeImages, probeProblems, probeVars, renderProbe, rewriteProbeImages } from './probes.ts';
import type { Direction } from './types.ts';

const direction = {
  palette: [
    { name: 'Paper', hex: '#F4EFE4', role: 'paper' },
    { name: 'Ink', hex: '#1B1814', role: 'ink' },
    { name: 'Red', hex: '#C8502B', role: 'accent' },
  ],
  type: { display: 'oswald', text: 'inter', note: '', uppercase: true },
} as unknown as Direction;

test('a direction hands its palette and type to probes', () => {
  const vars = probeVars(direction, 'monospace');
  expect(vars['--paper']).toBe('#F4EFE4');
  expect(vars['--accent']).toBe('#C8502B');
  expect(String(vars['--display'])).toContain('Oswald');
  expect(vars['--dcase']).toBe('uppercase');
  // No support colour given: one is derived from paper and ink.
  expect(vars['--support']).toMatch(/^#[0-9A-F]{6}$/);
});

test('a probe is sealed in a shadow root and escapes its text', () => {
  const html = renderProbe(
    { kind: 'sign', title: 'Sign', brand: 'A&B', line: '<b>24.5°</b>' },
    probeVars(direction, 'monospace'),
    { probe: () => '', image: () => undefined },
  );
  expect(html).toContain('<template shadowrootmode="open">');
  expect(html).toContain('&lt;b&gt;24.5°&lt;/b&gt;');
  expect(html).toContain('A&amp;B');
});

test('a bespoke probe is inlined as written', () => {
  const html = renderProbe(
    { kind: 'custom', title: 'Hero', file: 'probes/x.html', ratio: '16 / 9', ratioNarrow: '4 / 5' },
    probeVars(direction, 'monospace'),
    { probe: () => '<style>.x{color:red}</style><p class="x">Hi</p>', image: () => undefined },
  );
  expect(html).toContain('<div class="root"><style>.x{color:red}</style><p class="x">Hi</p></div>');
  expect(html).toContain('--ratio:16 / 9');
  expect(html).toContain('--ratio-narrow:4 / 5');
});

test('unsafe bespoke markup is named', () => {
  expect(probeProblems('<p>fine</p><style>.a{background:url(data:image/png;base64,AAAA)}</style>')).toEqual([]);
  expect(probeProblems('<p onclick="x()">a</p>')).toEqual(['contains an inline event handler']);
  expect(probeProblems('<style>@import "x.css";</style>')).toEqual(['uses @import']);
  expect(probeProblems('<iframe></iframe>')).toEqual(['embeds an outside resource']);
});

test('a bespoke probe may use local raster images and nothing remote', () => {
  const markup = `<style>.a{background:url(images/wall.webp)} .b{background:url("data:image/png;base64,AA")}</style>
<img src="images/a b.webp"><img src="images/field.jpg" alt=""><img src='../secret.png'><img src=/etc/x.png><img src="art.svg">`;
  expect(probeImages(markup)).toEqual(['images/wall.webp', 'images/field.jpg']);
  const problems = probeProblems(markup).join('\n');
  expect(problems).toContain('"../secret.png"');
  expect(problems).toContain('"/etc/x.png"');
  expect(problems).toContain('"art.svg"');
  expect(problems).toContain('"images/a b.webp"');
  expect(probeProblems('<img src="images/field.jpg"><i style="background:url(images/wall.webp)"></i>')).toEqual([]);
  expect(probeProblems('<img src="https://x.example/a.jpg">').join()).toContain('remote');
  expect(probeProblems('<img srcset="images/a.webp 2x">').join()).toContain('srcset');
});

test('local images of a probe are pointed at the built site', () => {
  const to = (path: string) => (path === 'images/missing.webp' ? undefined : `img/${path.replaceAll('/', '-')}`);
  expect(
    rewriteProbeImages(
      '<style>.a{background:url( "images/wall.webp" )}</style><img src="images/wall.webp"><img src="images/missing.webp">',
      to,
    ),
  ).toBe(
    '<style>.a{background:url( "img/images-wall.webp" )}</style><img src="img/images-wall.webp"><img src="images/missing.webp">',
  );
});

test('built-in probes take a photo and show its credit outside the frame', () => {
  const assets = { probe: () => '', image: (path: string) => `img/${path.replaceAll('/', '-')}` };
  const html = renderProbe(
    {
      kind: 'social',
      title: 'Post',
      brand: 'A',
      headline: 'B',
      image: 'images/field.webp',
      credit: 'Photo: N, CC BY 4.0',
    },
    probeVars(direction, 'monospace'),
    assets,
  );
  expect(html).toContain('<img src="img/images-field.webp" alt="">');
  expect(html).toContain('class="post photo"');
  expect(html).toMatch(/<\/template><\/div>\s*<figcaption>.*Photo: N, CC BY 4\.0/s);
  const custom = renderProbe({ kind: 'custom', title: 'X', file: 'probes/x.html' }, probeVars(direction, 'monospace'), {
    ...assets,
    probe: () => '<img src="images/field.webp">',
  });
  expect(custom).toContain('<img src="img/images-field.webp">');
});
