/**
 * Render production entrypoint (`node scripts/render-start.mjs`).
 *
 * Resolves the SQLite DB path with the same logic as
 * `apps/server/src/db/paths.ts`, except the default data directory is
 * `/tmp/bitemap-data` (Render's free tier has no persistent disk, so the
 * mock world is re-seeded on cold start). When the DB file is missing,
 * seeds it via `pnpm --filter @bitemap/server seed:mock`, then starts the
 * production server and forwards termination signals to it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Default data directory when DATA_DIR is unset (Render free tier). */
const DEFAULT_DATA_DIR = '/tmp/bitemap-data';

/** Expands a leading `~` (the only shell form the config files use). */
export function expandHome(path, homeDir = homedir()) {
  if (path === '~') return homeDir;
  if (path.startsWith('~/')) return join(homeDir, path.slice(2));
  return path;
}

/**
 * Resolves the DB path from env, mirroring `apps/server/src/db/paths.ts`:
 * an explicit `DB_PATH` (absolute or relative) wins; otherwise
 * `${DATA_DIR || /tmp/bitemap-data}/bitemap.db`, creating the data
 * directory on demand.
 */
export function resolveDbPath(env = process.env) {
  const explicit = env.DB_PATH?.trim();
  if (explicit !== undefined && explicit !== '') {
    return isAbsolute(explicit) ? explicit : resolve(explicit);
  }

  const dataDir = expandHome(env.DATA_DIR?.trim() || DEFAULT_DATA_DIR);
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, 'bitemap.db');
}

/** Seeds the mock world when the DB is missing, then starts the server. */
export function main(env = process.env) {
  const dbPath = resolveDbPath(env);
  if (!existsSync(dbPath)) {
    console.log(`[render-start] DB not found at ${dbPath}; seeding mock world...`);
    const { status } = spawnSync('pnpm', ['--filter', '@bitemap/server', 'seed:mock'], {
      stdio: 'inherit',
      // `seed:mock` calls `resetDb`, which refuses NODE_ENV=production as a safety guard.
      // Only reached when the DB file does not exist yet on an ephemeral cold start.
      env: { ...env, NODE_ENV: 'development' },
    });
    if (status !== 0) {
      process.exit(status ?? 1);
    }
  }

  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    stdio: 'inherit',
    env: process.env,
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      child.kill(signal);
    });
  }

  child.on('exit', (code, signal) => {
    process.exit(signal ? 1 : (code ?? 1));
  });

  return child;
}

const isDirectEntry =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isDirectEntry) {
  main();
}
