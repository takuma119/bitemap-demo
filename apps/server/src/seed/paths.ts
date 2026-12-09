/** Resolves committed files under `apps/server/seed/` in every run mode. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Candidate directories relative to this module. Under `tsx` the module is
 * `src/seed/paths.ts` (`../../seed` lands on `apps/server/seed`); the bundle is
 * `dist/index.js`, with the seed files copied to `dist/seed` by `build.mjs`
 * (`./seed` covers that, `../seed` running the bundle in place).
 */
const SEED_DIRS = ['./seed', '../seed', '../../seed', '../../../seed'] as const;

/** Absolute path to a committed seed file, or a clear error listing the candidates. */
export function resolveSeedFile(filename: string): string {
  const candidates = SEED_DIRS.map((dir) =>
    fileURLToPath(new URL(`${dir}/${filename}`, import.meta.url)),
  );
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`seed/${filename} not found (looked in ${candidates.join(', ')})`);
}
