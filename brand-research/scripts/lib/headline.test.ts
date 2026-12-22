import { expect, test } from 'bun:test';
import { headlineCrop, mergeLines, pickHeadline, type TextBlock } from './headline.ts';

const block = (over: Partial<TextBlock>): TextBlock => ({
  text: 'Text',
  size: 16,
  weight: '400',
  family: 'Inter',
  tag: 'div',
  x: 100,
  y: 100,
  w: 300,
  h: 20,
  chrome: false,
  control: false,
  ...over,
});

test('the headline is the largest block of content, not a menu row', () => {
  const pick = pickHeadline(
    [
      block({ text: 'Featured', size: 40, chrome: true, x: 0, y: 80, w: 200, h: 44 }),
      block({ text: 'Trade every game of the season', size: 34, tag: 'h1', y: 300, w: 700, h: 80 }),
      block({ text: 'A longer paragraph that explains the offer in detail.', size: 18, y: 400 }),
    ],
    1440,
    900,
  );
  expect(pick.block?.text).toBe('Trade every game of the season');
  expect(pick.unsure).toBeUndefined();
});

test('lines built as separate blocks become one headline; a rotating word keeps its line', () => {
  const lines = mergeLines([
    block({ text: 'Hire', size: 56, weight: '700', x: 48, y: 200, w: 130, h: 62 }),
    block({ text: 'a world of', size: 56, weight: '700', x: 48, y: 268, w: 320, h: 62 }),
    block({ text: 'talent, faster.', size: 56, weight: '700', x: 48, y: 336, w: 430, h: 62 }),
    block({ text: 'Compliantly hire and pay.', size: 18, x: 48, y: 420, w: 400, h: 24 }),
  ]);
  expect(lines.map((l) => l.text)).toEqual(['Hire a world of talent, faster.', 'Compliantly hire and pay.']);
  expect(lines[0]).toMatchObject({ x: 48, y: 200, w: 430, h: 198 });
});

test('two cards side by side are not merged', () => {
  const cards = mergeLines([
    block({ text: 'Payroll', size: 32, x: 100, y: 300, w: 200, h: 36 }),
    block({ text: 'Benefits', size: 32, x: 700, y: 300, w: 220, h: 36 }),
  ]);
  expect(cards).toHaveLength(2);
});

test('no specimen when unsure', () => {
  expect(pickHeadline([block({ text: 'Hire', size: 64, y: 200, w: 140, h: 70 })], 1440, 900).unsure).toContain(
    'only "Hire"',
  );
  expect(
    pickHeadline([block({ text: 'Welcome to the Open Economy', size: 90, x: 300, w: 1400, h: 100 })], 1440, 900).unsure,
  ).toContain('wider');
  expect(
    pickHeadline([block({ text: 'Live', size: 30, chrome: true }), block({ text: 'Odds 1.85', size: 12 })], 1440, 900)
      .unsure,
  ).toContain('menu');
  expect(pickHeadline([block({ text: 'small print only', size: 13 })], 1440, 900)).toEqual({
    unsure: 'no headline-sized text on the first screen',
  });
});

test('the crop takes the whole line box with air and stays in the window', () => {
  const crop = headlineCrop(block({ size: 60, x: 10, y: 400, w: 1000, h: 140 }), 1440, 900);
  expect(crop).toEqual({ x: 0, y: 388, width: 1038, height: 164 });
  const low = headlineCrop(block({ size: 60, x: 900, y: 800, w: 600, h: 140 }), 1440, 900);
  expect(low.x + low.width).toBeLessThanOrEqual(1440);
  expect(low.y + low.height).toBeLessThanOrEqual(900);
});
