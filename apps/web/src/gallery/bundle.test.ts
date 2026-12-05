import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from '../test/paths';

const DIST = resolve(repoRoot(), 'apps/web/dist');
const CHECKED_EXTENSIONS = new Set(['.html', '.js', '.css', '.json', '.map']);

function builtFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return builtFiles(path);
    const dot = name.lastIndexOf('.');
    const extension = dot === -1 ? '' : name.slice(dot);
    return CHECKED_EXTENSIONS.has(extension) ? [path] : [];
  });
}

/**
 * Dev-only gallery routes must disappear from the production bundle. The
 * verify also greps `apps/web/dist`, but keeping the assertion here makes a
 * stale build fail under `vitest` too. Skipped before the first build.
 */
const SRC = resolve(repoRoot(), 'apps/web/src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe('creature rendering', () => {
  it('does not import the prototype creature SVGs', () => {
    const hits = sourceFiles(SRC).filter((file) =>
      readFileSync(file, 'utf8').includes('v5-prototype/assets/creatures'),
    );
    expect(hits).toEqual([]);
  });
});

describe.skipIf(!existsSync(DIST))('production bundle', () => {
  it('contains no __gallery string', () => {
    const hits = builtFiles(DIST).filter((file) =>
      readFileSync(file, 'utf8').includes('__gallery'),
    );
    expect(hits).toEqual([]);
  });

  it('contains no creature SVG file', () => {
    const hits = builtFiles(DIST).filter((file) =>
      readFileSync(file, 'utf8').includes('assets/creatures/'),
    );
    expect(hits).toEqual([]);
  });
});
