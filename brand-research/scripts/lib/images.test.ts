import { expect, test } from 'bun:test';
import { parseHistogram } from './images.ts';

test('parses an ImageMagick histogram into shares', () => {
  const out = `
     9000: (255,255,255) #FFFFFF white
     2700: (31,95,255) #1F5FFF srgb(31,95,255)
      300: (20,20,20,255) #141414FF srgba(20,20,20,1)
`;
  expect(parseHistogram(out)).toEqual([
    { hex: '#FFFFFF', share: 0.75, hue: 'neutral' },
    { hex: '#1F5FFF', share: 0.225, hue: 'blue' },
    { hex: '#141414', share: 0.025, hue: 'neutral' },
  ]);
});
