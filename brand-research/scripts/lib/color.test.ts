import { expect, test } from 'bun:test';
import { contrast, hueName, isHex, mix, normalizeHex, textOn } from './color.ts';

test('normalizes short and lowercase HEX', () => {
  expect(normalizeHex('#abc')).toBe('#AABBCC');
  expect(normalizeHex('#ff6f23')).toBe('#FF6F23');
  expect(isHex('ff6f23')).toBe(false);
  expect(isHex('#ff6f2')).toBe(false);
});

test('contrast of black on white is 21', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  expect(contrast('#777777', '#FFFFFF')).toBeLessThan(4.5);
});

test('picks readable text for a background', () => {
  expect(textOn('#FFD400')).toBe('#111111');
  expect(textOn('#201547')).toBe('#FFFFFF');
});

test('mixes two colours', () => {
  expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
});

test('names hue families', () => {
  expect(hueName('#FF6F23')).toBe('orange');
  expect(hueName('#5938B7')).toBe('violet');
  expect(hueName('#00D18F')).toBe('green');
  expect(hueName('#1F5FFF')).toBe('blue');
  expect(hueName('#F4F1EC')).toBe('neutral');
  expect(hueName('#151515')).toBe('neutral');
});
