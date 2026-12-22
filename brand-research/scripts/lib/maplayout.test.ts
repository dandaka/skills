import { expect, test } from 'bun:test';
import { LABELLED, layoutLabels, numberedCollisions, overlap } from './maplayout.ts';

const point = (id: string, x: number, y: number, label = id) => ({ id, label, x, y });

test('a lone point gets its label on the right', () => {
  const { placed, collisions } = layoutLabels([point('a', 50, 50, 'Alpha')], LABELLED);
  expect(placed[0]?.anchor).toBe('start');
  expect(placed[0]?.dx).toBeGreaterThan(0);
  expect(collisions).toEqual([]);
});

test('a point at the right edge turns its label inward', () => {
  const { placed } = layoutLabels([point('a', 100, 50, 'A long brand name')], LABELLED);
  const box = placed[0]?.box;
  expect(box && box.x + box.w).toBeLessThanOrEqual(LABELLED.width);
});

test('neighbours get labels that do not overlap', () => {
  const points = [
    point('a', 50, 50, 'Northglass'),
    point('b', 54, 52, 'Mossbank'),
    point('c', 52, 46, 'Halvorn'),
    point('d', 47, 53, 'Quillfarm'),
  ];
  const { placed, collisions } = layoutLabels(points, LABELLED);
  expect(collisions).toEqual([]);
  for (const a of placed) for (const b of placed) if (a !== b) expect(overlap(a.box, b.box)).toBe(0);
});

test('labels stay out of obstacles', () => {
  const obstacle = { x: 320, y: 200, w: 200, h: 50 };
  const { placed } = layoutLabels([point('a', 50, 50, 'Alpha')], { ...LABELLED, obstacles: [obstacle] });
  expect(placed[0] && overlap(placed[0].box, obstacle)).toBe(0);
});

test('identical points are reported', () => {
  const points = [point('a', 30, 30), point('b', 30, 30)];
  expect(layoutLabels(points, LABELLED).collisions).toEqual([['a', 'b']]);
  expect(numberedCollisions(points)).toEqual([['a', 'b']]);
});

test('points a few units apart are fine on a phone', () => {
  expect(numberedCollisions([point('a', 30, 30), point('b', 38, 30)])).toEqual([]);
});
