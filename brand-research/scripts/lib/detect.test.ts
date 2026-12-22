import { expect, test } from 'bun:test';
import { classify, isEmptyPanel, isFlat, type PageFacts } from './detect.ts';

const page = (over: Partial<PageFacts>): PageFacts => ({
  status: 200,
  title: 'Halvorn. Climate for small greenhouses',
  text: 'Keep the crop steady. '.repeat(100),
  textLength: 2200,
  elements: 400,
  images: 12,
  challenge: false,
  ...over,
});

test('a normal page is ok', () => {
  expect(classify(page({})).kind).toBe('ok');
});

test('a challenge title is a bot wall', () => {
  expect(classify(page({ title: 'Just a moment...', text: 'Checking', textLength: 8 })).kind).toBe('blocked');
  expect(classify(page({ title: 'Доступ ограничен', textLength: 40 })).kind).toBe('blocked');
});

test('a short page asking to verify is a bot wall, a long article mentioning it is not', () => {
  expect(classify(page({ text: 'Verify you are human to continue', textLength: 32 })).kind).toBe('blocked');
  expect(classify(page({ text: 'How sites verify you are human. '.repeat(80), textLength: 2500 })).kind).toBe('ok');
});

test('a captcha widget on a full page is not a wall', () => {
  expect(classify(page({ challenge: true })).kind).toBe('ok');
  expect(classify(page({ challenge: true, text: '', textLength: 0, images: 0 })).kind).toBe('blocked');
});

test('HTTP errors and blank pages are reported', () => {
  expect(classify(page({ status: 404 }))).toEqual({ kind: 'error', reason: 'HTTP 404' });
  expect(classify(page({ status: 403, text: 'Forbidden', textLength: 9 })).kind).toBe('blocked');
  expect(classify(page({ text: '', textLength: 0, images: 0 })).kind).toBe('blank');
});

test('flat screenshots are caught', () => {
  expect(isFlat(0.001)).toBe(true);
  expect(isFlat(0.2)).toBe(false);
});

test('a film panel on one colour is empty; a picture may be mostly one colour', () => {
  expect(isEmptyPanel('video', 0.001, 1)).toBe(true);
  expect(isEmptyPanel('video', 0.09, 0.93)).toBe(true);
  expect(isEmptyPanel('video', 0.2, 0.4)).toBe(false);
  expect(isEmptyPanel('img', 0.09, 0.93)).toBe(false);
  expect(isEmptyPanel('img', 0.002, 1)).toBe(true);
});
