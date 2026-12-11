/**
 * One-command local dev startup (`pnpm dev`).
 *
 * Resolves the local SQLite database with the same rules as
 * `apps/server/src/db/paths.ts`, runs `pnpm setup` first when that file is
 * missing, defaults `OTP_FIXED_CODE` to `123456`, prints the iPhone 17 Pro
 * preview URLs, then spawns the web + server dev servers in parallel and
 * forwards termination signals to them.
 *
 * The path/env helpers are pure (injectable env + home directory, no
 * filesystem writes) so `scripts/dev.test.ts` can pin them down. Nothing
 * here runs on import: execution is guarded to direct `node scripts/dev.mjs`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Default data directory when DATA_DIR is unset (mirrors the server). */
const DEFAULT_DATA_DIR = '~/.bitemap-data';

/** Dev OTP the web app's one-click sign-in (and the README) rely on. */
const DEFAULT_OTP_FIXED_CODE = '123456';

/** Expands a leading `~` against an explicit home directory (pure). */
export function expandHome(path, homeDir = homedir()) {
  if (path === '~') return homeDir;
  if (path.startsWith('~/')) return join(homeDir, path.slice(2));
  return path;
}

/**
 * Resolves the local DB path from env, mirroring
 * `apps/server/src/db/paths.ts`: an explicit `DB_PATH` (trimmed, `~`
 * expanded) wins, otherwise `${DATA_DIR || ~/.bitemap-data}/bitemap.db`.
 * Unlike the server version this never creates directories.
 */
export function resolveDevDbPath(env = process.env, homeDir = homedir()) {
  const explicit = env.DB_PATH?.trim();
  if (explicit !== undefined && explicit !== '') {
    const expanded = expandHome(explicit, homeDir);
    return isAbsolute(expanded) ? expanded : resolve(expanded);
  }
  const dataDir = expandHome(env.DATA_DIR?.trim() || DEFAULT_DATA_DIR, homeDir);
  return join(dataDir, 'bitemap.db');
}

/**
 * Child-process env for dev: copies every defined entry and defaults
 * `OTP_FIXED_CODE` to `123456` only when the caller left it unset (an
 * explicit value, even empty, is preserved).
 */
export function buildDevEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) out[key] = value;
  }
  if (env.OTP_FIXED_CODE === undefined) out.OTP_FIXED_CODE = DEFAULT_OTP_FIXED_CODE;
  return out;
}

function main() {
  const childEnv = buildDevEnv(process.env);
  const dbPath = resolveDevDbPath(process.env, homedir());

  if (!existsSync(dbPath)) {
    console.log(`[dev] Local database not found at ${dbPath} — running pnpm setup...`);
    const setup = spawnSync('pnpm', ['setup'], { stdio: 'inherit', env: childEnv });
    if (setup.error) {
      console.error(`[dev] pnpm setup failed to start: ${setup.error.message}`);
      process.exit(1);
    }
    if (setup.status !== 0) process.exit(setup.status ?? 1);
  }

  const webPort = process.env.WEB_PORT ?? '5180';
  console.log('[dev] BiteMap local dev server');
  console.log(`[dev] iPhone 17 Pro preview: http://127.0.0.1:${webPort}`);
  console.log(`[dev] Raw view:             http://127.0.0.1:${webPort}/?raw=1`);
  console.log('[dev] Dev sign-in code: 123456 (OTP_FIXED_CODE)');

  const child = spawn('pnpm', ['--parallel', '-r', '--filter', './apps/*', 'dev'], {
    stdio: 'inherit',
    env: childEnv,
  });
  const forward = (signal) => () => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGINT', forward('SIGINT'));
  process.on('SIGTERM', forward('SIGTERM'));
  child.on('error', (error) => {
    console.error(`[dev] Failed to start dev servers: ${error.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => {
    process.exit(code ?? 1);
  });
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
