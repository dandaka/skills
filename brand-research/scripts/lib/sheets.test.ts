import { expect, test } from 'bun:test';
import { sheetGroups } from './sheets.ts';

test('sheets hold whole sections, a few per sheet', () => {
  const files = [
    '/r/00-intro-1.jpg',
    '/r/00-intro-2.jpg',
    '/r/01-brief.jpg',
    '/r/02-field-1.jpg',
    '/r/02-field-2.jpg',
    '/r/03-maps.jpg',
  ];
  expect(sheetGroups(files, 2)).toEqual([
    ['/r/00-intro-1.jpg', '/r/00-intro-2.jpg', '/r/01-brief.jpg'],
    ['/r/02-field-1.jpg', '/r/02-field-2.jpg', '/r/03-maps.jpg'],
  ]);
  expect(sheetGroups(files)).toHaveLength(1);
  expect(sheetGroups([])).toEqual([]);
});
