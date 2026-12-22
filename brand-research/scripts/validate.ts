/**
 * Checks a content folder: shape, missing images, sources of factual claims, map label collisions,
 * contrast, forbidden words, language mix and filler.
 *
 *   bun validate.ts <content-dir> [--strict]
 *
 * Exits 1 on any error; with --strict also on warnings.
 */
import { args, printIssues, validate } from './lib/cli.ts';
import { loadContent } from './lib/load.ts';

const { positionals, values } = args({ strict: 'boolean' });
const loaded = await loadContent(positionals[0] ?? '.');
const { errors, warnings } = printIssues(validate(loaded));
console.log(
  `\n${loaded.file}: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`,
);
if (errors || (values.strict && warnings)) process.exit(1);
