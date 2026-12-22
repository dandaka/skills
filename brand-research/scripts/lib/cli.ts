import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkContent, type Issue } from './check.ts';
import type { Loaded } from './load.ts';

/** Positional arguments and `--name value` options; unknown options are an error. */
export function args<T extends Record<string, 'string' | 'boolean'>>(options: T) {
  const parsed = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: Object.fromEntries(Object.entries(options).map(([name, type]) => [name, { type }])),
  });
  return {
    positionals: parsed.positionals,
    values: parsed.values as { [K in keyof T]?: T[K] extends 'string' ? string : boolean },
  };
}

export function validate(loaded: Loaded): Issue[] {
  return checkContent(loaded.content, {
    exists: (path) => existsSync(join(loaded.dir, path)),
    read: (path) => readFileSync(join(loaded.dir, path), 'utf8'),
  });
}

export function printIssues(issues: Issue[]): { errors: number; warnings: number } {
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warn');
  for (const issue of [...errors, ...warnings]) {
    console.log(`${issue.level === 'error' ? 'ERROR' : 'warn '}  ${issue.path || '(root)'}: ${issue.message}`);
  }
  return { errors: errors.length, warnings: warnings.length };
}

/** Runs tasks with a limit on how many run at once, keeping the order of results. */
export async function pool<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
