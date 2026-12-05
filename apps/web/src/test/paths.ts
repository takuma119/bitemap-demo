import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Find the monorepo root, so tests run from the root or from apps/web alike. */
export function repoRoot(start = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(resolve(dir, 'design/v5-prototype/js'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`cannot find the repository root from ${start}`);
    dir = parent;
  }
}
