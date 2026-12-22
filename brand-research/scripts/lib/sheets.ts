/** Splits the screenshots of a review into sheets of a few sections each, in reading order. */
import { basename } from 'node:path';

/** `07-patterns-2.jpg` belongs to section `07`. */
const sectionOf = (file: string) => basename(file).match(/^(\d+)-/)?.[1] ?? basename(file);

export function sheetGroups(files: string[], sectionsPerSheet = 6): string[][] {
  const sheets: string[][] = [];
  let sections = new Set<string>();
  for (const file of files) {
    const section = sectionOf(file);
    if (!sections.has(section) && sections.size === sectionsPerSheet) sections = new Set();
    if (sections.size === 0) sheets.push([]);
    sections.add(section);
    sheets.at(-1)?.push(file);
  }
  return sheets;
}
