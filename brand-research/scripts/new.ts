/**
 * Starts a content folder for a new research.
 *
 *   bun new.ts <content-dir> --brand "Name" [--lang en|ru]
 *
 * Writes content.ts (typed against this skill), capture.json and probes/. Never overwrites.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { args } from './lib/cli.ts';

const { positionals, values } = args({ brand: 'string', lang: 'string' });
const dir = resolve(positionals[0] ?? '');
if (!positionals[0] || !values.brand) throw new Error('Usage: bun new.ts <content-dir> --brand "Name" [--lang en|ru]');
const lang = values.lang === 'ru' ? 'ru' : 'en';
if (existsSync(join(dir, 'content.ts'))) throw new Error(`${join(dir, 'content.ts')} already exists`);
mkdirSync(join(dir, 'probes'), { recursive: true });

const types = relative(dir, resolve(import.meta.dir, 'lib/types.ts'));
const today = new Date().toISOString().slice(0, 10);
const title = lang === 'ru' ? 'Исследование рынка и конкурентов' : 'Market and competitor research';

writeFileSync(
  join(dir, 'content.ts'),
  `/**
 * Research content. The shape is \`Research\` in the skill's types; references/schema.md explains every
 * field and example/content.ts is a complete one. Check with: bun validate.ts <this folder>
 */
import type { Research } from '${types.startsWith('.') ? types : `./${types}`}';

const content: Research = {
  meta: {
    brand: ${JSON.stringify(values.brand)},
    title: ${JSON.stringify(title)},
    description: '',
    lang: '${lang}',
    date: '${today}',
    version: '0.1',
    captured: '${today}',
  },
  // theme: colours and fonts for this brand; omit for the neutral default.
  // rules: { forbidden: ['a name that must never appear'] },
  sources: [],
  brands: [],
  sections: [],
};

export default content;
`,
);
writeFileSync(
  join(dir, 'capture.json'),
  `${JSON.stringify([{ id: 'brand-id', name: 'Brand name', url: 'https://example.com', pages: [{ id: 'pricing', url: 'https://example.com/pricing' }] }], null, 2)}\n`,
);
writeFileSync(join(dir, '.gitignore'), 'dist/\nreview/\ncaptures/**/problem.webp\n');
console.log(`Created ${dir}: content.ts, capture.json, probes/. Next: fill capture.json and run capture.ts.`);
