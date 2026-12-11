/**
 * One-command local dev startup (`pnpm dev`).
 *
 * Resolves the local SQLite database with the same rules as
 * `apps/server/src/db/paths.ts`, runs `pnpm setup` first when that file is
 * missing, defaults `OTP_FIXED_CODE` to `123456` and the dev clock to
 * 16:00 Asia/Taipei today, prints the iPhone 17 Pro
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
import { fileURLToPath } from 'node:url';

/** Default data directory when DATA_DIR is unset (mirrors the server). */
const DEFAULT_DATA_DIR = '~/.bitemap-data';

/** Dev OTP the web app's one-click sign-in (and the README) rely on. */
const DEFAULT_OTP_FIXED_CODE = '123456';

/** Asia/Taipei offset from UTC (UTC+8, no DST). */
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Returns Unix epoch milliseconds for 16:00:00.000 Asia/Taipei (UTC+8) on
 * the Asia/Taipei calendar date containing `referenceNowMs`. (Pure.)
 */
export function taipei4pmMs(referenceNowMs = Date.now()) {
  const shifted = new Date(referenceNowMs + TAIPEI_OFFSET_MS);
  return Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    8,
    0,
    0,
    0,
  );
}

/** Expands a leading `~` against an explicit home directory (pure). */
export function expandHome(path, homeDir = homedir()) {
  if (path === '~') return homeDir;
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homeDir, path.slice(2));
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
 * explicit value, even empty, is preserved). When `FIXED_NOW_MS` is unset,
 * defaults it to 16:00 Asia/Taipei today (so stores are open) and defaults
 * `DEV_AUTH` to `1` (required whenever `FIXED_NOW_MS` is set). An explicit
 * `FIXED_NOW_MS`, even empty, is preserved as-is and does not force
 * `DEV_AUTH`.
 */
export function buildDevEnv(env = process.env, referenceNowMs = Date.now()) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) out[key] = value;
  }
  if (env.OTP_FIXED_CODE === undefined) out.OTP_FIXED_CODE = DEFAULT_OTP_FIXED_CODE;
  if (env.FIXED_NOW_MS === undefined) {
    out.FIXED_NOW_MS = String(taipei4pmMs(referenceNowMs));
    if (env.DEV_AUTH === undefined) out.DEV_AUTH = '1';
  }
  if (
    typeof out.FIXED_NOW_MS === 'string' &&
    out.FIXED_NOW_MS !== '' &&
    env.VITE_FIXED_NOW_MS === undefined
  ) {
    out.VITE_FIXED_NOW_MS = out.FIXED_NOW_MS;
  }
  return out;
}

/**
 * Whether `argv1` (typically `process.argv[1]`, the entry script path)
 * refers to the module at `metaUrl` (`import.meta.url`). Windows-safe:
 * on `win32` the comparison is case-insensitive (drive-letter casing can
 * differ between argv and the file URL) and backslash-normalized, so
 * `pnpm dev` never silently no-ops there. (Pure.)
 */
export function isDirectEntry(metaUrl, argv1 = process.argv[1], platform = process.platform) {
  if (!argv1) return false;
  let selfPath;
  try {
    selfPath = fileURLToPath(metaUrl);
  } catch {
    return false;
  }
  if (platform === 'win32') {
    const normalize = (value) =>
      String(value)
        .replace(/\\/g, '/')
        .replace(/^\/(?=[a-zA-Z]:\/)/, '')
        .toLowerCase();
    const entryRaw = String(argv1);
    const isWindowsAbsolute = /^[a-zA-Z]:[\\/]/.test(entryRaw) || entryRaw.startsWith('\\\\');
    const entryPath = isWindowsAbsolute ? entryRaw : resolve(entryRaw);
    return normalize(entryPath) === normalize(selfPath);
  }
  return resolve(String(argv1)) === selfPath;
}

function main() {
  const childEnv = buildDevEnv(process.env);
  const dbPath = resolveDevDbPath(process.env, homedir());

  if (!existsSync(dbPath)) {
    console.log(`[dev] Local database not found at ${dbPath} — running pnpm setup...`);
    const setup = spawnSync('pnpm', ['setup'], {
      stdio: 'inherit',
      env: childEnv,
      shell: process.platform === 'win32',
    });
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
  console.log('[dev] Dev sign-in: any phone & any OTP accepted (default code 123456)');
  if (childEnv.FIXED_NOW_MS) {
    console.log('[dev] Dev clock:            16:00 Asia/Taipei (FIXED_NOW_MS)');
  }

  const child = spawn('pnpm', ['--parallel', '-r', '--filter', './apps/*', 'dev'], {
    stdio: 'inherit',
    env: childEnv,
    shell: process.platform === 'win32',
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

const isMain = isDirectEntry(import.meta.url);
if (isMain) {
  main();
}
