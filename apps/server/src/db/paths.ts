import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Default data directory when DATA_DIR is unset. */
export const DEFAULT_DATA_DIR = '~/claude/bitemap-data';

/** Expands a leading `~` (the only shell form the config files use). */
export function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

/**
 * DB_PATH (absolute) wins; otherwise `${DATA_DIR}/bitemap.db`.
 * The data directory is created on demand.
 */
export function resolveDbPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.DB_PATH?.trim();
  if (explicit !== undefined && explicit !== '') {
    return isAbsolute(explicit) ? explicit : resolve(explicit);
  }

  const dataDir = expandHome(env.DATA_DIR?.trim() || DEFAULT_DATA_DIR);
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, 'bitemap.db');
}
