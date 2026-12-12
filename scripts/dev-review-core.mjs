/**
 * Core engine for the dev-only UI review loop (`pnpm review`).
 *
 * Pure Node ESM with zero npm dependencies. All state lives in
 * `<repoRoot>/.dev-review/` (gitignored): `state.json` (current round
 * status), `rounds.json` (one `RoundRecord` per checkpoint commit),
 * `draft.json` (the reviewer's in-progress annotations saved by the
 * dev-phone UI), `gallery.json` (saved Gallery images, newest first),
 * and `rounds/round-N/` per-round artifacts (screenshots,
 * `feedback.json` / `feedback.md`, `pr-summary.md`).
 *
 * Every git invocation goes through `execFileSync('git', args, ...)` with an
 * argument array — never a shell string — so paths and summaries can never
 * be interpreted by a shell. This module is dev tooling only; nothing here
 * runs in production.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REVIEW_DIR_NAME = '.dev-review';
const VALID_STATUSES = ['idle', 'working', 'ready', 'changes_requested', 'approved'];
const VALID_ROUND_STATUSES = ['baseline', 'ready', 'changes_requested', 'approved', 'reverted'];
const ALLOWED_ASSET_EXTENSIONS = new Set(['.png', '.json', '.md']);
const CONCEPT_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const CONCEPTS_ASSET_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.json', '.md']);
const VALID_CONCEPT_STATUSES = [
  'idle',
  'requested',
  'ready',
  'regenerating',
  'selected',
  'cancelled',
];
const CONCEPT_OPTION_INDEXES = [1, 2, 3];
const VALID_CONCEPT_TARGETS = ['redesign', 'new_page'];
const CONCEPT_ENGINES = new Set(['both', 'neon-high', 'nano-banana']);
const MAX_DIFF_LINES = 200;

/** A listener heartbeat older than this (ms) counts as disconnected. */
export const LISTENER_STALE_MS = 8000;

/** Repo-relative path of the design-concepts system prompt. */
export const DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH =
  'scripts/dev-review-concepts-system-prompt.md';

function nowIso() {
  return new Date().toISOString();
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Resolves an explicit round number: absent (`undefined`/`null`) or `0`
 * (the dev phone's idle draft sends `round: 0`) falls back, anything else
 * must be a positive integer.
 */
function resolveRoundNumber(value, fallback) {
  if (value === undefined || value === null || value === 0) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid round: expected a positive integer, received ${String(value)}.`);
  }
  return value;
}

/** Absolute path of the review data directory for a repo root. */
export function getReviewDir(repoRoot) {
  return path.join(repoRoot, REVIEW_DIR_NAME);
}

function roundsRoot(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'rounds');
}

function roundDir(repoRoot, roundNum) {
  return path.join(roundsRoot(repoRoot), `round-${roundNum}`);
}

/** Repo-relative POSIX path for a per-round artifact (stored in records). */
function roundRelPath(roundNum, fileName) {
  return `${REVIEW_DIR_NAME}/rounds/round-${roundNum}/${fileName}`;
}

function ensureReviewDir(repoRoot) {
  mkdirSync(roundsRoot(repoRoot), { recursive: true });
}

/** A git commit SHA (short or full) safe to use as a path segment. */
const COMMIT_SHA_RE = /^[a-f0-9]{7,40}$/i;

/** Whether `value` is a hex commit SHA usable as a preview-cache key. */
export function isValidCommitSha(value) {
  return typeof value === 'string' && COMMIT_SHA_RE.test(value);
}

/** Absolute path of the pre-built interactive preview bundle for a round. */
export function getPreviewDistDir(repoRoot, roundNum) {
  return path.join(getReviewDir(repoRoot), 'rounds', `round-${roundNum}`, 'dist');
}

/**
 * Absolute path of the commit-keyed preview bundle cache
 * (`.dev-review/previews/<sha>/dist`). Invalid SHAs collapse to an
 * `invalid` segment so the result always stays under `previews/`.
 */
export function getCommitPreviewDistDir(repoRoot, commitSha) {
  const segment = isValidCommitSha(commitSha) ? commitSha : 'invalid';
  return path.join(getReviewDir(repoRoot), 'previews', segment, 'dist');
}

/**
 * Whether a usable preview bundle exists for a round: the commit-keyed
 * cache first (when `commitSha` is valid), then the per-round build.
 */
export function hasPreviewBuild(repoRoot, roundNum, commitSha = null) {
  if (
    isValidCommitSha(commitSha) &&
    existsSync(path.join(getCommitPreviewDistDir(repoRoot, commitSha), 'index.html'))
  ) {
    return true;
  }
  return existsSync(path.join(getPreviewDistDir(repoRoot, roundNum), 'index.html'));
}

/**
 * Prunes old preview bundles so at most `maxKeep` survive: `round-0` is
 * always preserved (when it has a build), plus the newest `maxKeep - 1`
 * rounds whose `dist/index.html` exists. Every other round's `dist/` is
 * deleted. The commit-keyed cache under `previews/` is pruned the same
 * way, keeping the `maxKeep` most recently modified preview directories.
 * Returns the pruned round numbers in ascending order.
 */
export function prunePreviewBuilds(repoRoot, maxKeep = 50) {
  const roundsDir = roundsRoot(repoRoot);
  let entries;
  try {
    entries = readdirSync(roundsDir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const distRounds = [];
  const builtRounds = [];
  for (const entry of entries) {
    const match = /^round-(\d+)$/.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    const roundNum = Number(match[1]);
    const distDir = getPreviewDistDir(repoRoot, roundNum);
    if (!existsSync(distDir)) continue;
    distRounds.push(roundNum);
    if (existsSync(path.join(distDir, 'index.html'))) builtRounds.push(roundNum);
  }
  const keepOthers = Math.max(0, maxKeep - 1);
  const keep = new Set([...builtRounds].sort((a, b) => b - a).slice(0, keepOthers));
  if (builtRounds.includes(0)) keep.add(0);
  const pruned = [];
  for (const roundNum of distRounds) {
    if (keep.has(roundNum)) continue;
    try {
      rmSync(getPreviewDistDir(repoRoot, roundNum), { recursive: true, force: true });
      pruned.push(roundNum);
    } catch {
      // Best effort: a locked bundle is retried on the next prune pass.
    }
  }

  // Commit-keyed cache: keep the `maxKeep` most recently modified previews.
  const previewsDir = path.join(getReviewDir(repoRoot), 'previews');
  let previewEntries;
  try {
    previewEntries = readdirSync(previewsDir, { withFileTypes: true });
  } catch {
    previewEntries = [];
  }
  const previews = [];
  for (const entry of previewEntries) {
    if (!entry.isDirectory()) continue;
    const previewDir = path.join(previewsDir, entry.name);
    let mtimeMs = 0;
    for (const candidate of [previewDir, path.join(previewDir, 'dist')]) {
      try {
        mtimeMs = Math.max(mtimeMs, statSync(candidate).mtimeMs);
      } catch {
        // Missing candidate: the other stat (if any) still gives a time.
      }
    }
    previews.push({ name: entry.name, dir: previewDir, mtimeMs });
  }
  const keepPreviews = new Set(
    previews
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, Math.max(0, maxKeep))
      .map((entry) => entry.name),
  );
  for (const preview of previews) {
    if (keepPreviews.has(preview.name)) continue;
    try {
      rmSync(preview.dir, { recursive: true, force: true });
    } catch {
      // Best effort: a locked bundle is retried on the next prune pass.
    }
  }
  return pruned.sort((a, b) => a - b);
}

/**
 * Injects a synchronous bootstrap script right after `<head>` (or at the
 * start of the document when there is none) so a pre-built preview served
 * under `/__dev-review/preview/v<N>/` (round number) or
 * `/__dev-review/preview/sha/<sha>/` (full prefix string) behaves like the
 * live app on any historical commit: the preview prefix is stripped from
 * the pathname (so `createBrowserRouter` needs no `basename`), the
 * dev-phone frame is signalled, the initial theme is applied, service
 * workers are disabled, and the parent frame can drive
 * theme/navigation via `postMessage`.
 */
export function injectPreviewBootstrap(html, prefixOrRound) {
  const prefix =
    typeof prefixOrRound === 'string' ? prefixOrRound : `/__dev-review/preview/v${prefixOrRound}`;
  const bootstrap = [
    '<script>',
    '(function () {',
    '  try {',
    `    var prefix = '${prefix}';`,
    '    var currentPath = window.location.pathname;',
    '    var nextPath = currentPath;',
    "    if (currentPath === prefix) { nextPath = '/'; }",
    "    else if (currentPath.indexOf(prefix + '/') === 0) { nextPath = currentPath.slice(prefix.length) || '/'; }",
    '    if (nextPath !== currentPath) {',
    "      window.history.replaceState(null, '', nextPath + window.location.search + window.location.hash);",
    '    }',
    "    document.documentElement.dataset.devPhone = '1';",
    '    var themeParam = null;',
    "    try { themeParam = new URLSearchParams(window.location.search).get('theme'); } catch (e) { themeParam = null; }",
    '    var isDark;',
    "    if (themeParam === 'dark') { isDark = true; }",
    "    else if (themeParam === 'light') { isDark = false; }",
    "    else { try { isDark = localStorage.getItem('bm.theme') === 'dark'; } catch (e) { isDark = false; } }",
    "    document.documentElement.classList.toggle('dark', isDark);",
    "    try { if ('serviceWorker' in navigator) { navigator.serviceWorker.register = () => Promise.resolve({}); } } catch (e) {}",
    "    window.addEventListener('message', (e) => {",
    '      try {',
    '        if (!e || e.origin !== window.location.origin) return;',
    '        var data = e.data;',
    "        if (!data || typeof data !== 'object') return;",
    "        if (data.type === 'bm:set-theme') {",
    "          document.documentElement.classList.toggle('dark', data.mode === 'dark');",
    "          try { localStorage.setItem('bm.theme', data.mode); } catch (err) {}",
    "        } else if (data.type === 'bm:navigate') {",
    '          var route = data.route;',
    "          if (typeof route === 'string' && route.startsWith('/') && route !== window.location.pathname) {",
    "            window.history.pushState(null, '', route);",
    "            window.dispatchEvent(new PopStateEvent('popstate'));",
    '          }',
    '        }',
    '      } catch (err) {}',
    '    });',
    '  } catch (e) {}',
    '})();',
    '</script>',
  ].join('\n');
  const source = typeof html === 'string' ? html : String(html ?? '');
  const headMatch = /<head\b[^>]*>/i.exec(source);
  if (!headMatch) return bootstrap + source;
  const insertAt = headMatch.index + headMatch[0].length;
  return source.slice(0, insertAt) + bootstrap + source.slice(insertAt);
}

/**
 * Runs git and returns trimmed stdout, or null when the command fails
 * (not a repo, unborn HEAD, detached HEAD probes, ...). Never throws.
 */
function gitOut(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

/** Runs git and throws a readable Error (with git's stderr) on failure. */
function git(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }).trim();
  } catch (error) {
    const stderr = error?.stderr ? String(error.stderr).trim() : '';
    const detail = stderr || error?.message || 'git command failed';
    throw new Error(`git ${args.join(' ')} failed: ${detail}`, { cause: error });
  }
}

/** Exit code of a git command (0 = success), using execFileSync throughout. */
function gitStatus(repoRoot, args) {
  try {
    execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return 0;
  } catch (error) {
    return typeof error?.status === 'number' ? error.status : 1;
  }
}

/**
 * Snapshot of the repo's git state. Handles detached HEAD (branch null),
 * unborn branches with no commits yet (headSha null, branch from the HEAD
 * symref), and non-repo directories. `isClean` ignores `.dev-review/`
 * entirely so review bookkeeping never blocks revert/checkpoint flows in
 * repos without the gitignore entry.
 */
export function getGitInfo(repoRoot) {
  let branch = gitOut(repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (!branch) {
    const abbreviated = gitOut(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
    branch = abbreviated && abbreviated !== 'HEAD' ? abbreviated : null;
  }
  const headSha = gitOut(repoRoot, ['rev-parse', 'HEAD']);
  const porcelain = gitOut(repoRoot, ['status', '--porcelain']);
  let isClean = true;
  if (porcelain === null) {
    isClean = true;
  } else if (porcelain !== '') {
    isClean = porcelain
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .every((line) => {
        const filePath = line.slice(3).split(' -> ').pop() ?? '';
        return filePath === REVIEW_DIR_NAME || filePath.startsWith(`${REVIEW_DIR_NAME}/`);
      });
  }
  return {
    branch,
    headSha,
    isClean,
    isMainBranch: branch === 'main' || branch === 'master',
  };
}

function readJsonFile(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

const REPLACE_RETRY_DELAYS_MS = [15, 25, 35, 50];
const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      // Busy wait fallback when Atomics.wait is unavailable.
    }
  }
}

/**
 * Renames `tmpPath` over `filePath`, retrying transient Windows lock errors
 * (`EPERM`/`EACCES`/`EBUSY` from watchers, Vite polling, or Defender holding
 * a handle) up to 5 times with a brief pause. Falls back to a direct write
 * of `content` so a locked target never loses the update.
 */
function replaceFileSync(tmpPath, filePath, content) {
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      renameSync(tmpPath, filePath);
      return;
    } catch (error) {
      lastError = error;
      if (!TRANSIENT_RENAME_CODES.has(error?.code)) throw error;
      if (attempt < 4) sleepSync(REPLACE_RETRY_DELAYS_MS[attempt]);
    }
  }
  if (lastError && TRANSIENT_RENAME_CODES.has(lastError.code)) {
    writeFileSync(filePath, content, 'utf8');
    try {
      unlinkSync(tmpPath);
    } catch {
      // Best effort: the direct write already landed the content.
    }
    return;
  }
  throw lastError;
}

/** Atomic JSON write: temp file in the same directory, then rename. */
function writeJsonAtomic(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const content = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmpPath, content, 'utf8');
    replaceFileSync(tmpPath, filePath, content);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Temp file may not exist; the original error is the useful one.
    }
    throw error;
  }
}

function writeTextAtomic(filePath, text) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmpPath, text, 'utf8');
    replaceFileSync(tmpPath, filePath, text);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // See writeJsonAtomic.
    }
    throw error;
  }
}

/**
 * Normalizes working-route values: keeps unique strings starting with
 * `/`, stripped of any `?query` / `#hash` suffix and trailing slashes.
 * A bare string is split on commas and whitespace.
 */
export function normalizeWorkingRoutes(value) {
  const candidates = [];
  if (typeof value === 'string') {
    candidates.push(...value.split(/[,\s]+/));
  } else if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry !== 'string') continue;
      candidates.push(...entry.split(/[,\s]+/));
    }
  }
  const seen = new Set();
  const routes = [];
  for (const candidate of candidates) {
    const stripped = candidate.split(/[?#]/)[0] ?? '';
    if (!stripped.startsWith('/')) continue;
    const normalized = stripped.length > 1 ? stripped.replace(/\/+$/, '') : stripped;
    if (normalized === '' || normalized.startsWith('//') || seen.has(normalized)) continue;
    seen.add(normalized);
    routes.push(normalized);
  }
  return routes;
}

/** First path segments that are filesystem roots, never app routes. */
const SUMMARY_ROUTE_IGNORE_FIRST_SEGMENTS = new Set([
  'apps',
  'etc',
  'home',
  'opt',
  'private',
  'root',
  'src',
  'srv',
  'tmp',
  'usr',
  'var',
]);

/**
 * Finds route-like tokens in a summary (e.g. `/me`, `/chat-home`,
 * `/map-place`, `/legal/privacy`). A token must follow the start of the
 * string or a separator, so file paths like `apps/web/...` never match,
 * and filesystem roots like `/home/...` are ignored.
 */
export function extractRoutesFromSummary(summary) {
  if (typeof summary !== 'string' || summary === '') return [];
  const pattern =
    /(?:^|[\s(,`'"“”‘’=:：、，。；！？「『【\u3400-\u9fff])(\/[a-z][a-z0-9-]*(?:\/[a-z0-9-]+)*)/g;
  const seen = new Set();
  const routes = [];
  for (const match of summary.matchAll(pattern)) {
    const route = match[1];
    if (!route) continue;
    const firstSegment = route.slice(1).split('/')[0];
    if (SUMMARY_ROUTE_IGNORE_FIRST_SEGMENTS.has(firstSegment)) continue;
    if (seen.has(route)) continue;
    seen.add(route);
    routes.push(route);
  }
  return routes;
}

function defaultState(gitInfo) {
  return {
    status: 'idle',
    round: 0,
    agent: null,
    summary: '',
    updatedAt: nowIso(),
    locked: false,
    workingRoutes: [],
    branch: gitInfo?.branch ?? null,
    headSha: gitInfo?.headSha ?? null,
    approvedRound: null,
  };
}

function normalizeState(raw, gitInfo) {
  const base = defaultState(gitInfo);
  if (!isPlainObject(raw)) return base;
  const workingRoutes = normalizeWorkingRoutes(raw.workingRoutes);
  return {
    status: VALID_STATUSES.includes(raw.status) ? raw.status : 'idle',
    round: toFiniteNumber(raw.round) ?? 0,
    agent: typeof raw.agent === 'string' ? raw.agent : null,
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
    locked: raw.locked === true,
    workingRoutes: workingRoutes.length > 0 ? workingRoutes : normalizeWorkingRoutes(raw.routes),
    branch: gitInfo?.branch ?? (typeof raw.branch === 'string' ? raw.branch : null),
    headSha: gitInfo?.headSha ?? (typeof raw.headSha === 'string' ? raw.headSha : null),
    approvedRound: toFiniteNumber(raw.approvedRound),
  };
}

/**
 * Reads `.dev-review/state.json`, normalized with safe defaults and merged
 * with the repo's fresh branch/HEAD so callers never act on stale git info.
 */
export function readState(repoRoot) {
  const gitInfo = getGitInfo(repoRoot);
  const raw = readJsonFile(path.join(getReviewDir(repoRoot), 'state.json'), null);
  return normalizeState(raw, gitInfo);
}

function writeState(repoRoot, state) {
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'state.json'), state);
}

function normalizeRound(raw) {
  if (!isPlainObject(raw)) return null;
  const round = toFiniteNumber(raw.round);
  if (round === null) return null;
  const workingRoutes = normalizeWorkingRoutes(raw.workingRoutes);
  return {
    round,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
    agent: typeof raw.agent === 'string' ? raw.agent : null,
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    branch: typeof raw.branch === 'string' ? raw.branch : null,
    commitSha: typeof raw.commitSha === 'string' ? raw.commitSha : null,
    parentSha: typeof raw.parentSha === 'string' ? raw.parentSha : null,
    diffStat: typeof raw.diffStat === 'string' ? raw.diffStat : '',
    filesChanged: Array.isArray(raw.filesChanged)
      ? raw.filesChanged.filter((f) => typeof f === 'string')
      : [],
    status: VALID_ROUND_STATUSES.includes(raw.status) ? raw.status : 'ready',
    feedbackJsonPath: typeof raw.feedbackJsonPath === 'string' ? raw.feedbackJsonPath : null,
    feedbackMdPath: typeof raw.feedbackMdPath === 'string' ? raw.feedbackMdPath : null,
    prSummaryPath: typeof raw.prSummaryPath === 'string' ? raw.prSummaryPath : null,
    approvedAt: typeof raw.approvedAt === 'string' ? raw.approvedAt : null,
    revertedFromRound: toFiniteNumber(raw.revertedFromRound),
    workingRoutes: workingRoutes.length > 0 ? workingRoutes : normalizeWorkingRoutes(raw.routes),
    screenshots: Array.isArray(raw.screenshots)
      ? raw.screenshots.map((shot) => {
          if (!isPlainObject(shot)) return shot;
          const normalizedShot = { ...shot };
          if ('commitSha' in shot) {
            normalizedShot.commitSha = typeof shot.commitSha === 'string' ? shot.commitSha : null;
          }
          if ('capturedAt' in shot) {
            normalizedShot.capturedAt =
              typeof shot.capturedAt === 'string' ? shot.capturedAt : null;
          }
          return normalizedShot;
        })
      : [],
  };
}

/** Reads `.dev-review/rounds.json` as normalized records sorted by round. */
export function readRounds(repoRoot) {
  const raw = readJsonFile(path.join(getReviewDir(repoRoot), 'rounds.json'), []);
  if (!Array.isArray(raw)) return [];
  const byRound = new Map();
  for (const record of raw.map(normalizeRound).filter((entry) => entry !== null)) {
    byRound.set(record.round, record);
  }
  return [...byRound.values()].sort((a, b) => a.round - b.round);
}

function writeRounds(repoRoot, rounds) {
  const sorted = [...rounds].sort((a, b) => a.round - b.round);
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'rounds.json'), sorted);
}

function maxRoundIn(rounds) {
  return rounds.reduce((max, record) => Math.max(max, record.round), 0);
}

function normalizeDraft(raw, fallbackRound = 0) {
  const source = isPlainObject(raw) ? raw : {};
  return {
    round: toFiniteNumber(source.round) ?? fallbackRound,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : nowIso(),
    generalNote: typeof source.generalNote === 'string' ? source.generalNote : '',
    edits: Array.isArray(source.edits) ? source.edits : [],
    deletes: Array.isArray(source.deletes) ? source.deletes : [],
    pins: Array.isArray(source.pins) ? source.pins : [],
    additions: Array.isArray(source.additions) ? source.additions : [],
  };
}

/** Reads `.dev-review/draft.json`, normalized to the canonical draft shape. */
export function readDraft(repoRoot) {
  const raw = readJsonFile(path.join(getReviewDir(repoRoot), 'draft.json'), null);
  if (raw === null) return normalizeDraft(null, readState(repoRoot).round);
  return normalizeDraft(raw, readState(repoRoot).round);
}

/** Writes the draft atomically and returns the normalized draft. */
export function saveDraft(repoRoot, draft) {
  ensureReviewDir(repoRoot);
  const normalized = normalizeDraft(draft, readState(repoRoot).round);
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'draft.json'), normalized);
  return normalized;
}

function normalizeViewport(raw) {
  const source = isPlainObject(raw) ? raw : {};
  return {
    route: typeof source.route === 'string' && source.route !== '' ? source.route : '/',
    theme: source.theme === 'dark' ? 'dark' : 'light',
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : nowIso(),
  };
}

/**
 * Reads `.dev-review/viewport.json` (the route/theme currently shown in
 * the dev phone), defaulting to `{ route: '/', theme: 'light' }`.
 */
export function readViewport(repoRoot) {
  const raw = readJsonFile(path.join(getReviewDir(repoRoot), 'viewport.json'), null);
  return normalizeViewport(raw);
}

/**
 * Persists the currently shown route/theme and returns the saved viewport.
 * Missing fields keep the previously saved value (or the defaults).
 */
export function saveViewport(repoRoot, viewport = {}) {
  ensureReviewDir(repoRoot);
  const source = isPlainObject(viewport) ? viewport : {};
  const previous = readViewport(repoRoot);
  const next = normalizeViewport({
    route: typeof source.route === 'string' && source.route !== '' ? source.route : previous.route,
    theme: source.theme === 'dark' || source.theme === 'light' ? source.theme : previous.theme,
    updatedAt: nowIso(),
  });
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'viewport.json'), next);
  return next;
}

function listenerPath(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'listener.json');
}

/**
 * Records live AI-agent presence in `.dev-review/listener.json` so the
 * dev-phone UI can show that a live session is connected and will receive
 * feedback automatically. `startedAt` is preserved across refreshes.
 */
export function writeListenerHeartbeat(repoRoot, { pid, agent, session } = {}) {
  const filePath = listenerPath(repoRoot);
  const existing = readJsonFile(filePath, null);
  const now = nowIso();
  const targetPid = pid ?? process.pid;
  const record = {
    pid: targetPid,
    agent: agent || 'ai-agent',
    session: session ?? null,
    startedAt:
      isPlainObject(existing) &&
      existing.pid === targetPid &&
      typeof existing.startedAt === 'string' &&
      existing.startedAt !== ''
        ? existing.startedAt
        : now,
    lastSeenAt: now,
  };
  writeJsonAtomic(filePath, record);
  return record;
}

/**
 * Reads `.dev-review/listener.json`, returning `null` when it is missing,
 * unreadable, or older than `LISTENER_STALE_MS` relative to `nowMs`.
 */
export function readListener(repoRoot, nowMs = Date.now()) {
  const raw = readJsonFile(listenerPath(repoRoot), null);
  if (!isPlainObject(raw)) return null;
  const pid = toFiniteNumber(raw.pid);
  if (pid === null) return null;
  const lastSeenMs = typeof raw.lastSeenAt === 'string' ? Date.parse(raw.lastSeenAt) : NaN;
  if (!Number.isFinite(lastSeenMs)) return null;
  if (nowMs - lastSeenMs > LISTENER_STALE_MS) return null;
  return {
    pid,
    agent: typeof raw.agent === 'string' && raw.agent !== '' ? raw.agent : 'ai-agent',
    session: typeof raw.session === 'string' ? raw.session : null,
    startedAt:
      typeof raw.startedAt === 'string' && raw.startedAt !== '' ? raw.startedAt : raw.lastSeenAt,
    lastSeenAt: raw.lastSeenAt,
  };
}

/**
 * Returns the fresh listener when it belongs to a different pid (a newer
 * agent session has taken over the reviewer UI), otherwise `null` (own
 * heartbeat, no heartbeat, or a stale one).
 */
export function isListenerOwnedByOther(repoRoot, pid = process.pid, nowMs = Date.now()) {
  const listener = readListener(repoRoot, nowMs);
  return listener !== null && listener.pid !== pid ? listener : null;
}

/**
 * Removes `.dev-review/listener.json`. When `pid` is given, a fresh file
 * owned by a different pid is kept; an unreadable or stale file is always
 * removed. Passing `null` forces removal.
 */
export function clearListener(repoRoot, pid = process.pid) {
  const filePath = listenerPath(repoRoot);
  if (!existsSync(filePath)) return;
  if (pid !== null && pid !== undefined) {
    const raw = readJsonFile(filePath, null);
    if (isPlainObject(raw) && toFiniteNumber(raw.pid) !== pid) {
      const lastSeenMs = typeof raw.lastSeenAt === 'string' ? Date.parse(raw.lastSeenAt) : NaN;
      const stale = !Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > LISTENER_STALE_MS;
      if (!stale) return;
    }
  }
  try {
    unlinkSync(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    // Windows may hold the file open (watchers, concurrent readers):
    // EPERM/EBUSY during exit cleanup must never crash the caller.
    try {
      rmSync(filePath, { force: true });
    } catch {
      // Best effort: a leftover stale heartbeat is ignored by readers.
    }
  }
}

function emptyDraft(round) {
  return {
    round,
    updatedAt: nowIso(),
    generalNote: '',
    edits: [],
    deletes: [],
    pins: [],
    additions: [],
  };
}

/**
 * Diff summary (`--stat` text) and changed-file list between two commits.
 * Empty results when either side is missing or git cannot diff them.
 */
function computeDiff(repoRoot, fromSha, toSha) {
  if (!fromSha || !toSha || fromSha === toSha) return { diffStat: '', filesChanged: [] };
  const diffStat = gitOut(repoRoot, ['diff', '--stat', fromSha, toSha]) ?? '';
  const names = gitOut(repoRoot, ['diff', '--name-only', fromSha, toSha]) ?? '';
  return {
    diffStat,
    filesChanged: names.split(/\r?\n/).filter((line) => line.trim() !== ''),
  };
}

/**
 * Ensures a version record exists for the current git commit on the
 * current branch. The first call creates the `v0` baseline; a later call
 * after a new commit lands creates the next ready round with the diff
 * against the previous version. Repeat calls for the same commit reuse
 * the existing record (the highest round sharing that commit).
 */
export function ensureCommitVersion(repoRoot, { summary } = {}) {
  const gitInfo = getGitInfo(repoRoot);
  const rounds = readRounds(repoRoot);
  const state = readState(repoRoot);
  const branchRounds = gitInfo.branch
    ? rounds.filter((r) => !r.branch || r.branch === gitInfo.branch)
    : rounds;

  if (gitInfo.headSha) {
    const matches = branchRounds.filter((r) => r.commitSha === gitInfo.headSha);
    if (matches.length > 0) {
      const existing = [...matches].sort((a, b) => b.round - a.round)[0];
      return { round: existing.round, record: existing, created: false, rounds };
    }
  }

  const commitSubject = gitOut(repoRoot, ['log', '-1', '--pretty=%s']);

  if (branchRounds.length === 0) {
    const baselineRound = rounds.some((r) => r.round === 0)
      ? Math.max(state.round, maxRoundIn(rounds)) + 1
      : 0;
    const record = {
      round: baselineRound,
      createdAt: nowIso(),
      agent: state.agent,
      summary: summary || commitSubject || 'Baseline (before AI changes)',
      branch: gitInfo.branch,
      commitSha: gitInfo.headSha,
      parentSha: null,
      diffStat: '',
      filesChanged: [],
      status: 'baseline',
      feedbackJsonPath: null,
      feedbackMdPath: null,
      prSummaryPath: null,
      approvedAt: null,
      revertedFromRound: null,
      workingRoutes: [],
      screenshots: [],
    };
    const nextRounds = [...rounds, record].sort((a, b) => a.round - b.round);
    ensureReviewDir(repoRoot);
    writeRounds(repoRoot, nextRounds);
    return { round: baselineRound, record, created: true, rounds: nextRounds };
  }

  if (!gitInfo.headSha) {
    const latest = branchRounds[branchRounds.length - 1];
    return { round: latest.round, record: latest, created: false, rounds };
  }

  const newRoundNum = Math.max(state.round, maxRoundIn(rounds)) + 1;
  const previous = branchRounds[branchRounds.length - 1];
  const { diffStat, filesChanged } = computeDiff(repoRoot, previous.commitSha, gitInfo.headSha);
  const record = {
    round: newRoundNum,
    createdAt: nowIso(),
    agent: state.agent,
    summary: summary || commitSubject || `Commit ${gitInfo.headSha.slice(0, 7)}`,
    branch: gitInfo.branch,
    commitSha: gitInfo.headSha,
    parentSha: previous.commitSha,
    diffStat,
    filesChanged,
    status: 'ready',
    feedbackJsonPath: null,
    feedbackMdPath: null,
    prSummaryPath: null,
    approvedAt: null,
    revertedFromRound: null,
    workingRoutes: [],
    screenshots: [],
  };
  const nextRounds = [...rounds, record].sort((a, b) => a.round - b.round);
  ensureReviewDir(repoRoot);
  writeRounds(repoRoot, nextRounds);
  return { round: newRoundNum, record, created: true, rounds: nextRounds };
}

/** Routes stored under `workingRoutes` (or the `routes` alias) on an object. */
function routesFromRouteFields(source) {
  if (!isPlainObject(source)) return [];
  const fromWorkingRoutes = normalizeWorkingRoutes(source.workingRoutes);
  return fromWorkingRoutes.length > 0 ? fromWorkingRoutes : normalizeWorkingRoutes(source.routes);
}

/** Routes named by annotated items (`route` or `target.route`). */
function routesFromAnnotatedItems(source) {
  if (!isPlainObject(source)) return [];
  const routes = [];
  const collect = (items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isPlainObject(item)) continue;
      const route = item.route ?? item.target?.route;
      if (typeof route === 'string') routes.push(route);
    }
  };
  collect(source.screenshots);
  collect(source.edits);
  collect(source.deletes);
  collect(source.pins);
  collect(source.additions);
  return normalizeWorkingRoutes(routes);
}

function routesFromFeedbackFile(repoRoot, roundNum) {
  if (!roundNum) return [];
  const raw = readJsonFile(path.join(roundDir(repoRoot, roundNum), 'feedback.json'), null);
  return routesFromAnnotatedItems(raw);
}

function routesFromDraft(repoRoot) {
  const routes = routesFromAnnotatedItems(readDraft(repoRoot));
  const raw = readJsonFile(path.join(getReviewDir(repoRoot), 'draft.json'), null);
  routes.push(...routesFromRouteFields(raw));
  return normalizeWorkingRoutes(routes);
}

/**
 * Routes to carry into a new working round when none were given or
 * inferred from the summary: the routes of the round being resumed, or
 * the routes from the latest `changes_requested` round / pending
 * feedback (its record, its `feedback.json`, the draft, then the
 * previous state).
 */
function fallbackWorkingRoutes(repoRoot, state, rounds) {
  if (state.status === 'working') {
    const current = normalizeWorkingRoutes(state.workingRoutes);
    if (current.length > 0) return current;
  }
  const latest = rounds.length > 0 ? rounds[rounds.length - 1] : null;
  const hasPendingFeedback =
    latest?.status === 'changes_requested' || state.status === 'changes_requested';
  if (!hasPendingFeedback) return [];
  if (latest) {
    const fromRecord = routesFromRouteFields(latest);
    if (fromRecord.length > 0) return fromRecord;
  }
  const feedbackRound =
    state.status === 'changes_requested' && state.round > 0 ? state.round : latest?.round;
  const fromFeedback = routesFromFeedbackFile(repoRoot, feedbackRound);
  if (fromFeedback.length > 0) return fromFeedback;
  const fromDraft = routesFromDraft(repoRoot);
  if (fromDraft.length > 0) return fromDraft;
  const fromState = routesFromRouteFields(state);
  if (fromState.length > 0) return fromState;
  return extractRoutesFromSummary(state.summary);
}

/**
 * Begins (or resumes) a working round: sets `status: 'working'` and
 * `locked: true` so the dev phone knows the UI is being edited. Resuming
 * while already working keeps the current round number. `workingRoutes`
 * comes from explicit `routes`, else the summary, else pending feedback.
 */
export function startRound(repoRoot, { summary = '', agent = 'ai-agent', routes = [] } = {}) {
  const gitInfo = getGitInfo(repoRoot);
  const state = readState(repoRoot);
  const rounds = readRounds(repoRoot);
  const round =
    state.status === 'working' && state.round > 0
      ? state.round
      : Math.max(state.round, maxRoundIn(rounds)) + 1;
  let workingRoutes = normalizeWorkingRoutes(routes);
  if (workingRoutes.length === 0) workingRoutes = extractRoutesFromSummary(summary);
  if (workingRoutes.length === 0) workingRoutes = fallbackWorkingRoutes(repoRoot, state, rounds);
  const nextState = {
    ...state,
    status: 'working',
    locked: true,
    workingRoutes,
    round,
    summary,
    agent,
    updatedAt: nowIso(),
    branch: gitInfo.branch,
    headSha: gitInfo.headSha,
  };
  ensureReviewDir(repoRoot);
  writeState(repoRoot, nextState);
  return { state: nextState, git: gitInfo };
}

/**
 * Marks the current round ready for review. Unless `noCommit` is set, all
 * working-tree changes (excluding `.dev-review/`) are staged and committed
 * as a `chore(review): round N` checkpoint first; on `main`/`master` that
 * is refused outright. The round record captures the checkpoint commit,
 * its parent, and the diff against the previous round.
 */
export function readyRound(repoRoot, { summary = '', agent = null, noCommit = false } = {}) {
  let gitInfo = getGitInfo(repoRoot);
  if (!noCommit && gitInfo.isMainBranch) {
    throw new Error(
      `Refusing to create a review checkpoint commit on '${gitInfo.branch}'. ` +
        'Switch to a feature branch (e.g. git checkout -b feat/...) or pass --no-commit for local-only review.',
    );
  }

  const state = readState(repoRoot);
  const rounds = readRounds(repoRoot);
  const roundNum =
    state.status === 'working' && state.round > 0
      ? state.round
      : Math.max(state.round, maxRoundIn(rounds)) + 1;

  const previous = [...rounds]
    .filter((record) => record.round !== roundNum)
    .sort((a, b) => b.round - a.round)[0];
  const parentSha = previous?.commitSha ?? gitInfo.headSha ?? null;

  if (!noCommit && !gitInfo.isClean) {
    git(repoRoot, ['add', '-A']);
    gitOut(repoRoot, ['reset', '-q', '--', '.dev-review']);
    const stagedStatus = gitStatus(repoRoot, ['diff', '--cached', '--quiet']);
    if (stagedStatus !== 0) {
      const message = `chore(review): round ${roundNum}${summary ? ` — ${summary}` : ''}`;
      git(repoRoot, ['commit', '-m', message]);
    }
  }

  gitInfo = getGitInfo(repoRoot);
  const commitSha = gitInfo.headSha;

  let { diffStat, filesChanged } = computeDiff(repoRoot, parentSha, commitSha);
  if (!parentSha || !commitSha || parentSha === commitSha) {
    const headParent = commitSha ? gitOut(repoRoot, ['rev-parse', 'HEAD~1']) : null;
    if (headParent && commitSha) {
      ({ diffStat, filesChanged } = computeDiff(repoRoot, headParent, commitSha));
    }
  }

  const effectiveSummary = summary || state.summary || '';
  const resolvedAgent = agent ?? state.agent;
  const existing = rounds.find((record) => record.round === roundNum);
  const record = {
    round: roundNum,
    createdAt: existing?.createdAt ?? nowIso(),
    agent: resolvedAgent ?? 'ai-agent',
    summary: effectiveSummary,
    branch: gitInfo.branch,
    commitSha,
    parentSha,
    diffStat,
    filesChanged,
    status: 'ready',
    feedbackJsonPath: existing?.feedbackJsonPath ?? null,
    feedbackMdPath: existing?.feedbackMdPath ?? null,
    prSummaryPath: existing?.prSummaryPath ?? null,
    approvedAt: existing?.approvedAt ?? null,
    revertedFromRound: existing?.revertedFromRound ?? null,
    workingRoutes:
      state.workingRoutes?.length > 0 ? state.workingRoutes : (existing?.workingRoutes ?? []),
    screenshots: existing?.screenshots ?? [],
  };

  const nextRounds = [...rounds.filter((entry) => entry.round !== roundNum), record].sort(
    (a, b) => a.round - b.round,
  );
  const nextState = {
    ...state,
    status: 'ready',
    locked: false,
    workingRoutes: [],
    round: roundNum,
    summary: effectiveSummary,
    agent: resolvedAgent,
    updatedAt: nowIso(),
    branch: gitInfo.branch,
    headSha: gitInfo.headSha,
  };

  ensureReviewDir(repoRoot);
  writeRounds(repoRoot, nextRounds);
  writeState(repoRoot, nextState);

  let changedForWarning = filesChanged;
  if (noCommit) {
    const porcelain = gitOut(repoRoot, ['status', '--porcelain', '--untracked-files=all']) ?? '';
    changedForWarning = porcelain
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => (line.slice(3).split(' -> ').pop() ?? '').trim())
      .filter((file) => file !== '' && file !== '.dev-review' && !file.startsWith('.dev-review/'));
  }
  const backendFiles = changedForWarning.filter((file) => file.startsWith('apps/server/'));
  const warnings =
    state.approvedRound === null && backendFiles.length > 0
      ? [
          `Warning: backend files under apps/server/ were modified before UI approval (${backendFiles.join(', ')}). Keep UI review rounds frontend-only until the developer approves the UI.`,
        ]
      : [];

  return { state: nextState, round: record, git: gitInfo, warnings };
}

/** Manually unlocks a working round without a checkpoint (dev-phone escape hatch). */
export function unlockReview(repoRoot) {
  const gitInfo = getGitInfo(repoRoot);
  const state = readState(repoRoot);
  const nextState = {
    ...state,
    status: 'ready',
    locked: false,
    workingRoutes: [],
    summary: state.summary || 'Unlocked manually',
    updatedAt: nowIso(),
    branch: gitInfo.branch,
    headSha: gitInfo.headSha,
  };
  ensureReviewDir(repoRoot);
  writeState(repoRoot, nextState);
  return { state: nextState };
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value;
  }
  return '';
}

function targetOf(item) {
  return isPlainObject(item?.target) ? item.target : null;
}

function componentNameOf(item) {
  const target = targetOf(item);
  return (
    firstString(
      item?.component,
      item?.componentName,
      item?.name,
      target?.componentName,
      target?.component,
      target?.name,
      target?.tagName,
    ) || 'Unknown component'
  );
}

function selectorOf(item) {
  const target = targetOf(item);
  return firstString(
    item?.selector,
    item?.cssSelector,
    item?.path,
    target?.selector,
    target?.cssSelector,
    target?.path,
  );
}

function formatRect(rect) {
  if (typeof rect === 'string') return rect;
  if (!isPlainObject(rect)) return null;
  const x = rect.x ?? rect.left;
  const y = rect.y ?? rect.top;
  const width = rect.width ?? rect.w;
  const height = rect.height ?? rect.h;
  const parts = [];
  if (typeof x === 'number') parts.push(`x=${x}`);
  if (typeof y === 'number') parts.push(`y=${y}`);
  if (typeof width === 'number') parts.push(`w=${width}`);
  if (typeof height === 'number') parts.push(`h=${height}`);
  return parts.length > 0 ? parts.join(', ') : null;
}

function rectCoord(rect, keys) {
  if (!isPlainObject(rect)) return null;
  for (const key of keys) {
    if (typeof rect[key] === 'number') return rect[key];
  }
  return null;
}

function deltaOf(edit, key, fromKeys, toKeys) {
  if (typeof edit?.[key] === 'number') return edit[key];
  const from = rectCoord(edit?.beforeRect ?? edit?.before, fromKeys);
  const to = rectCoord(edit?.afterRect ?? edit?.after, toKeys);
  return from !== null && to !== null ? to - from : null;
}

function formatDelta(value) {
  return value === null ? '?' : String(value);
}

function screenshotPathsOf(shot) {
  if (typeof shot === 'string') return shot === '' ? [] : [shot];
  if (!isPlainObject(shot)) return [];
  const paths = [];
  const before = firstString(shot.beforePath, shot.path);
  const annotated = firstString(shot.annotatedPath);
  if (before) paths.push(before);
  if (annotated) paths.push(annotated);
  return paths;
}

/**
 * Renders a submission (`feedback.json` shape written by `submitFeedback`)
 * as concise Markdown: one section per route (derived from each item's
 * `route`, or from an explicit `routes` array), with layout moves, removals,
 * numbered pins and screenshots. Field aliases (`componentName`, `kind`,
 * `before`/`after` rects, ...) are tolerated so both UI drafts and payloads
 * render the same way.
 */
export function buildFeedbackMarkdown(feedback) {
  const source = isPlainObject(feedback) ? feedback : {};
  const round = toFiniteNumber(source.round) ?? 0;
  const branch = firstString(source.branch) || 'unknown';
  const commitSha = firstString(source.commitSha) || 'unknown';
  const submittedAt = firstString(source.createdAt, source.timestamp, source.submittedAt);
  const generalNote = firstString(source.generalNote, source.note, source.summary);

  const edits = [];
  const deletes = [];
  const pins = [];
  const screenshots = [];
  const additions = [];

  const collect = (items, kind) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isPlainObject(item) && typeof item !== 'string') continue;
      kind.push(item);
    }
  };

  if (Array.isArray(source.routes)) {
    for (const routeEntry of source.routes) {
      if (!isPlainObject(routeEntry)) continue;
      const route = firstString(routeEntry.route, routeEntry.path);
      const tag = (items) =>
        (Array.isArray(items) ? items : []).map((item) =>
          isPlainObject(item) && !item.route ? { ...item, route } : item,
        );
      collect(tag(routeEntry.edits), edits);
      collect(tag(routeEntry.deletes), deletes);
      collect(tag(routeEntry.pins), pins);
      collect(tag(routeEntry.screenshots), screenshots);
      collect(tag(routeEntry.additions), additions);
    }
  }
  collect(source.edits, edits);
  collect(source.deletes, deletes);
  collect(source.pins, pins);
  collect(source.screenshots, screenshots);
  collect(source.additions, additions);

  const routeOf = (item) =>
    isPlainObject(item) && typeof item.route === 'string' && item.route !== ''
      ? item.route
      : 'General';

  const routeOrder = [];
  const byRoute = new Map();
  const bucketFor = (route) => {
    if (!byRoute.has(route)) {
      byRoute.set(route, { edits: [], deletes: [], pins: [], screenshots: [], additions: [] });
      routeOrder.push(route);
    }
    return byRoute.get(route);
  };
  for (const edit of edits) bucketFor(routeOf(edit)).edits.push(edit);
  for (const deletion of deletes) bucketFor(routeOf(deletion)).deletes.push(deletion);
  for (const pin of pins) bucketFor(routeOf(pin)).pins.push(pin);
  for (const shot of screenshots) bucketFor(routeOf(shot)).screenshots.push(shot);
  for (const addition of additions) bucketFor(routeOf(addition)).additions.push(addition);

  const lines = [];
  lines.push(`# UI review feedback — round ${round}`);
  lines.push('');
  lines.push(`- Round: ${round}`);
  lines.push(`- Branch: \`${branch}\``);
  lines.push(`- Commit: \`${commitSha}\``);
  if (submittedAt) lines.push(`- Submitted: ${submittedAt}`);
  lines.push('');
  lines.push('## Overall note');
  lines.push('');
  lines.push(generalNote || '_(none)_');

  let pinCounter = 0;
  for (const route of routeOrder) {
    const bucket = byRoute.get(route);
    lines.push('');
    lines.push(`## Route \`${route}\``);

    if (bucket.edits.length > 0) {
      lines.push('');
      lines.push('### Layout moves & resizes');
      lines.push('');
      for (const edit of bucket.edits) {
        const item = isPlainObject(edit) ? edit : {};
        const dx = deltaOf(item, 'dx', ['x', 'left'], ['x', 'left']);
        const dy = deltaOf(item, 'dy', ['y', 'top'], ['y', 'top']);
        const dw = deltaOf(item, 'dw', ['width', 'w'], ['width', 'w']);
        const dh = deltaOf(item, 'dh', ['height', 'h'], ['height', 'h']);
        const debugSource = firstString(
          item.debugSource,
          item.source,
          targetOf(item)?.debugSource,
          targetOf(item)?.source,
        );
        const selector = selectorOf(item);
        let line = `- **${componentNameOf(item)}**`;
        if (debugSource) line += ` (${debugSource})`;
        if (selector) line += ` \`${selector}\``;
        line += ` — dx ${formatDelta(dx)}, dy ${formatDelta(dy)}, dw ${formatDelta(dw)}, dh ${formatDelta(dh)}`;
        lines.push(line);
        const before = formatRect(item.beforeRect ?? item.before);
        const after = formatRect(item.afterRect ?? item.after);
        if (before) lines.push(`  - Before: \`${before}\``);
        if (after) lines.push(`  - After: \`${after}\``);
      }
    }

    if (bucket.deletes.length > 0) {
      lines.push('');
      lines.push('### Marked for removal');
      lines.push('');
      for (const deletion of bucket.deletes) {
        const item = isPlainObject(deletion) ? deletion : {};
        const selector = selectorOf(item);
        const snippet = firstString(
          item.textSnippet,
          item.snippet,
          item.text,
          targetOf(item)?.textSnippet,
          targetOf(item)?.snippet,
          targetOf(item)?.text,
        );
        const reason = firstString(item.reason, item.note);
        let line = `- **${componentNameOf(item)}**`;
        if (selector) line += ` \`${selector}\``;
        if (snippet) line += ` — "${snippet}"`;
        if (reason) line += ` — ${reason}`;
        lines.push(line);
      }
    }

    if (bucket.pins.length > 0) {
      lines.push('');
      lines.push('### Comment pins');
      lines.push('');
      for (const pin of bucket.pins) {
        const item = isPlainObject(pin) ? pin : {};
        pinCounter += 1;
        const rawNumber = toFiniteNumber(item.number);
        const pinNumber = rawNumber !== null && rawNumber > 0 ? rawNumber : pinCounter;
        const rawType = firstString(item.type, item.kind, item.category, item.label) || 'Note';
        const type = rawType.charAt(0).toUpperCase() + rawType.slice(1);
        const selector = selectorOf(item);
        const note = firstString(item.note, item.text, item.comment, item.message);
        const x = typeof item.x === 'number' ? item.x : rectCoord(item.coords, ['x']);
        const y = typeof item.y === 'number' ? item.y : rectCoord(item.coords, ['y']);
        let line = `${pinNumber}. #${pinNumber} [${type}] **${componentNameOf(item)}**`;
        if (selector) line += ` \`${selector}\``;
        if (x !== null && y !== null) line += ` at (${x}, ${y})`;
        if (note) line += ` — ${note}`;
        lines.push(line);
      }
    }

    if (bucket.additions.length > 0) {
      lines.push('');
      lines.push('### Added components (basic shapes)');
      lines.push('');
      for (const addition of bucket.additions) {
        const item = isPlainObject(addition) ? addition : {};
        const rawShape = firstString(item.shape, item.kind, item.type) || 'box';
        const shapeLabel = rawShape.toUpperCase();
        const rectText = formatRect(item.rect);
        const label = firstString(item.label, item.note, item.text);
        let line = `- **[${shapeLabel}]**`;
        if (rectText) line += ` \`${rectText}\``;
        if (label) line += ` — "${label}"`;
        lines.push(line);
      }
    }

    const shotLines = [];
    for (const shot of bucket.screenshots) {
      for (const shotPath of screenshotPathsOf(shot)) {
        shotLines.push(`- \`${shotPath}\``);
      }
    }
    if (shotLines.length > 0) {
      lines.push('');
      lines.push('### Screenshots');
      lines.push('');
      lines.push(...shotLines);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * One-paragraph prompt the developer can paste into any AI agent chat to
 * pick up the latest review feedback.
 */
export function buildAgentPrompt({ round, feedbackMdPath, feedbackJsonPath, summaryCounts } = {}) {
  const counts = isPlainObject(summaryCounts) ? summaryCounts : {};
  const parts = [];
  if (typeof counts.edits === 'number') parts.push(`${counts.edits} layout moves`);
  if (typeof counts.deletes === 'number') parts.push(`${counts.deletes} removals`);
  if (typeof counts.pins === 'number') parts.push(`${counts.pins} comment pins`);
  if (typeof counts.additions === 'number' && counts.additions > 0)
    parts.push(`${counts.additions} added shapes`);
  if (typeof counts.screenshots === 'number') parts.push(`${counts.screenshots} screenshots`);
  const countsText = parts.length > 0 ? ` (${parts.join(', ')})` : '';
  return (
    `Please address the UI review feedback for round ${round}${countsText}: ` +
    `read \`${feedbackMdPath}\` (machine-readable copy: \`${feedbackJsonPath}\`) ` +
    `and the screenshots under \`.dev-review/rounds/round-${round}/\`, make the requested changes, ` +
    `then run \`pnpm review ready "<summary of your changes>"\` to checkpoint the round for re-review. ` +
    `UI/frontend only: do not implement backend (apps/server/) changes yet — use mock/placeholder data until the developer approves the UI.`
  );
}

function slugifyRoute(route) {
  const slug = String(route ?? '')
    .replace(/[?#].*$/, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 'home';
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodePngDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const comma = dataUrl.indexOf(',');
  if (comma === -1 || !dataUrl.startsWith('data:')) return null;
  const header = dataUrl.slice(0, comma);
  if (!header.includes(';base64')) return null;
  try {
    const buffer = Buffer.from(dataUrl.slice(comma + 1), 'base64');
    if (buffer.length < PNG_SIGNATURE.length) return null;
    return buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ? buffer : null;
  } catch {
    return null;
  }
}

/**
 * Unique screenshot file path inside `roundDirPath`; appends `-2`, `-3`, ...
 * on collision so repeated submissions of the same route never overwrite.
 */
function uniquePngPath(dirPath, baseName, taken) {
  let candidate = path.join(dirPath, `${baseName}.png`);
  let counter = 2;
  while (existsSync(candidate) || taken.has(candidate)) {
    candidate = path.join(dirPath, `${baseName}-${counter}.png`);
    counter += 1;
  }
  taken.add(candidate);
  return candidate;
}

function toRepoPosixPath(repoRoot, absolutePath) {
  return path.relative(repoRoot, absolutePath).split(path.sep).join('/').replace(/\\/g, '/');
}

/**
 * Records a review submission: saves any base64 screenshots into
 * `rounds/round-N/`, writes `feedback.json` + `feedback.md`, flips the
 * round/state to `changes_requested`, and resets the draft for the next
 * round. Returns the paths plus a ready-to-paste agent prompt.
 */
export function submitFeedback(repoRoot, payload = {}) {
  const source = isPlainObject(payload) ? payload : {};
  const state = readState(repoRoot);
  const rounds = readRounds(repoRoot);
  const gitInfo = getGitInfo(repoRoot);
  const roundNum = resolveRoundNumber(source.round, state.round > 0 ? state.round : 1);

  ensureReviewDir(repoRoot);
  const dirPath = roundDir(repoRoot, roundNum);
  mkdirSync(dirPath, { recursive: true });

  const taken = new Set();
  const savedScreenshots = [];
  const inputShots = Array.isArray(source.screenshots) ? source.screenshots : [];
  inputShots.forEach((shot, index) => {
    if (!isPlainObject(shot)) return;
    const route = typeof shot.route === 'string' ? shot.route : '';
    const theme = typeof shot.theme === 'string' ? shot.theme : null;
    const slug = slugifyRoute(route || `shot-${index + 1}`);
    let beforePath = null;
    let annotatedPath = null;

    const beforeBytes = decodePngDataUrl(shot.beforeDataUrl ?? shot.before);
    if (beforeBytes) {
      const filePath = uniquePngPath(dirPath, `before-${slug}`, taken);
      writeFileSync(filePath, beforeBytes);
      beforePath = toRepoPosixPath(repoRoot, filePath);
    } else if (typeof shot.beforePath === 'string' && shot.beforePath !== '') {
      beforePath = shot.beforePath.split(path.sep).join('/').replace(/\\/g, '/');
    }

    const annotatedBytes = decodePngDataUrl(shot.annotatedDataUrl ?? shot.annotated);
    if (annotatedBytes) {
      const filePath = uniquePngPath(dirPath, `annotated-${slug}`, taken);
      writeFileSync(filePath, annotatedBytes);
      annotatedPath = toRepoPosixPath(repoRoot, filePath);
    } else if (typeof shot.annotatedPath === 'string' && shot.annotatedPath !== '') {
      annotatedPath = shot.annotatedPath.split(path.sep).join('/').replace(/\\/g, '/');
    }

    if (beforePath !== null || annotatedPath !== null) {
      savedScreenshots.push({ route, theme, beforePath, annotatedPath });
    }
  });

  const edits = Array.isArray(source.edits) ? source.edits : [];
  const deletes = Array.isArray(source.deletes) ? source.deletes : [];
  const pins = Array.isArray(source.pins) ? source.pins : [];
  const additions = Array.isArray(source.additions) ? source.additions : [];
  const feedback = {
    round: roundNum,
    branch: gitInfo.branch,
    commitSha: gitInfo.headSha,
    createdAt: nowIso(),
    generalNote: typeof source.generalNote === 'string' ? source.generalNote : '',
    edits,
    deletes,
    pins,
    additions,
    screenshots: savedScreenshots,
  };

  const feedbackJsonPath = roundRelPath(roundNum, 'feedback.json');
  const feedbackMdPath = roundRelPath(roundNum, 'feedback.md');
  writeJsonAtomic(path.join(dirPath, 'feedback.json'), feedback);
  writeTextAtomic(path.join(dirPath, 'feedback.md'), buildFeedbackMarkdown(feedback));

  const existing = rounds.find((record) => record.round === roundNum);
  const existingScreenshots = Array.isArray(existing?.screenshots) ? existing.screenshots : [];
  const mergedScreenshots =
    savedScreenshots.length === 0
      ? [...existingScreenshots]
      : [
          ...existingScreenshots,
          ...savedScreenshots.filter(
            (shot) =>
              !existingScreenshots.some(
                (entry) =>
                  entry.route === shot.route &&
                  entry.theme === shot.theme &&
                  entry.beforePath === shot.beforePath &&
                  entry.annotatedPath === shot.annotatedPath,
              ),
          ),
        ];
  const feedbackRoutes = routesFromAnnotatedItems(feedback);
  const carriedRoutes = feedbackRoutes.length > 0 ? feedbackRoutes : routesFromRouteFields(state);
  let record;
  if (existing) {
    record = {
      ...existing,
      status: 'changes_requested',
      feedbackJsonPath,
      feedbackMdPath,
      workingRoutes: existing.workingRoutes?.length > 0 ? existing.workingRoutes : carriedRoutes,
      screenshots: mergedScreenshots,
    };
  } else {
    const previous = [...rounds].sort((a, b) => b.round - a.round)[0];
    record = {
      round: roundNum,
      createdAt: nowIso(),
      agent: state.agent,
      summary: state.summary || '',
      branch: gitInfo.branch,
      commitSha: gitInfo.headSha,
      parentSha: previous?.commitSha ?? null,
      diffStat: '',
      filesChanged: [],
      status: 'changes_requested',
      feedbackJsonPath,
      feedbackMdPath,
      prSummaryPath: null,
      approvedAt: null,
      revertedFromRound: null,
      workingRoutes: carriedRoutes,
      screenshots: mergedScreenshots,
    };
  }
  const nextRounds = [...rounds.filter((entry) => entry.round !== roundNum), record].sort(
    (a, b) => a.round - b.round,
  );

  const nextState = {
    ...state,
    status: 'changes_requested',
    locked: false,
    workingRoutes: [],
    round: roundNum,
    updatedAt: nowIso(),
    branch: gitInfo.branch,
    headSha: gitInfo.headSha,
  };

  writeRounds(repoRoot, nextRounds);
  writeState(repoRoot, nextState);
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'draft.json'), emptyDraft(roundNum + 1));

  const agentPrompt = buildAgentPrompt({
    round: roundNum,
    feedbackMdPath,
    feedbackJsonPath,
    summaryCounts: {
      edits: edits.length,
      deletes: deletes.length,
      pins: pins.length,
      additions: additions.length,
      screenshots: savedScreenshots.length,
    },
  });

  return {
    round: roundNum,
    state: nextState,
    feedbackJsonPath,
    feedbackMdPath,
    screenshots: savedScreenshots,
    agentPrompt,
  };
}

/**
 * Saves one PNG snapshot for a round (or the `v0` baseline) and upserts
 * it into that round's `screenshots` in `rounds.json`. The file lands at
 * `rounds/round-<n>/snapshot-<slug>-<theme>.png` so routes/themes never
 * collide; re-saving the same route+theme overwrites it and replaces
 * the earlier snapshot entry. Throws a 400-style Error on a bad PNG.
 */
export function recordRoundSnapshot(
  repoRoot,
  { round, route, theme, dataUrl, isBaseline = false, summary } = {},
) {
  const bytes = decodePngDataUrl(dataUrl);
  if (!bytes) {
    const error = new Error('Invalid PNG data URL.');
    error.statusCode = 400;
    throw error;
  }
  const state = readState(repoRoot);
  const rounds = readRounds(repoRoot);
  const gitInfo = getGitInfo(repoRoot);
  const viewport = readViewport(repoRoot);
  const resolvedRoute = typeof route === 'string' && route !== '' ? route : viewport.route;
  const resolvedTheme =
    theme === 'dark' || theme === 'light' ? theme : viewport.theme === 'dark' ? 'dark' : 'light';

  let roundNum;
  if (isBaseline === true || round === 0) {
    roundNum = 0;
  } else {
    roundNum = resolveRoundNumber(round, state.round > 0 ? state.round : 0);
  }

  ensureReviewDir(repoRoot);
  const dirPath = roundDir(repoRoot, roundNum);
  mkdirSync(dirPath, { recursive: true });
  const slug = slugifyRoute(resolvedRoute);
  const filePath = path.join(dirPath, `snapshot-${slug}-${resolvedTheme}.png`);
  writeFileSync(filePath, bytes);
  const relPath = toRepoPosixPath(repoRoot, filePath);
  const shotRecord = {
    route: resolvedRoute,
    theme: resolvedTheme,
    beforePath: relPath,
    annotatedPath: null,
    commitSha: gitInfo.headSha,
    capturedAt: nowIso(),
  };

  const upsert = (existingShots) => {
    const shots = Array.isArray(existingShots) ? [...existingShots] : [];
    const index = shots.findIndex(
      (entry) =>
        entry.route === resolvedRoute &&
        entry.theme === resolvedTheme &&
        (entry.annotatedPath === null || entry.annotatedPath === undefined),
    );
    if (index >= 0) {
      shots[index] = shotRecord;
    } else {
      shots.push(shotRecord);
    }
    return shots;
  };

  const existing = rounds.find((record) => record.round === roundNum);
  let record;
  if (existing) {
    record = { ...existing, screenshots: upsert(existing.screenshots) };
  } else if (roundNum === 0) {
    record = {
      round: 0,
      createdAt: nowIso(),
      agent: state.agent,
      summary: summary || 'Baseline (before AI changes)',
      branch: gitInfo.branch,
      commitSha: gitInfo.headSha,
      parentSha: null,
      diffStat: '',
      filesChanged: [],
      status: 'baseline',
      feedbackJsonPath: null,
      feedbackMdPath: null,
      prSummaryPath: null,
      approvedAt: null,
      revertedFromRound: null,
      workingRoutes: [],
      screenshots: [shotRecord],
    };
  } else {
    record = {
      round: roundNum,
      createdAt: nowIso(),
      agent: state.agent,
      summary: summary || state.summary || '',
      branch: gitInfo.branch,
      commitSha: gitInfo.headSha,
      parentSha: null,
      diffStat: '',
      filesChanged: [],
      status: state.status === 'approved' ? 'approved' : 'ready',
      feedbackJsonPath: null,
      feedbackMdPath: null,
      prSummaryPath: null,
      approvedAt: null,
      revertedFromRound: null,
      workingRoutes: normalizeWorkingRoutes(state.workingRoutes),
      screenshots: [shotRecord],
    };
  }

  const nextRounds = [...rounds.filter((entry) => entry.round !== roundNum), record].sort(
    (a, b) => a.round - b.round,
  );
  writeRounds(repoRoot, nextRounds);
  return { round: roundNum, screenshot: shotRecord, rounds: nextRounds };
}

/**
 * Approves a round: marks it approved, writes `pr-summary.md` (branch,
 * approved commit, rounds completed, files changed, developer note) for
 * the eventual PR description, updates state, and clears the draft.
 */
export function approveRound(repoRoot, { round = undefined, note = '' } = {}) {
  const state = readState(repoRoot);
  const rounds = readRounds(repoRoot);
  const gitInfo = getGitInfo(repoRoot);
  const target = resolveRoundNumber(round, state.round > 0 ? state.round : 1);
  const approvedAt = nowIso();

  const existing = rounds.find((record) => record.round === target);
  const record = existing
    ? { ...existing, status: 'approved', approvedAt }
    : {
        round: target,
        createdAt: approvedAt,
        agent: state.agent,
        summary: state.summary || '',
        branch: gitInfo.branch,
        commitSha: gitInfo.headSha,
        parentSha: null,
        diffStat: '',
        filesChanged: [],
        status: 'approved',
        feedbackJsonPath: null,
        feedbackMdPath: null,
        prSummaryPath: null,
        approvedAt,
        revertedFromRound: null,
        workingRoutes: normalizeWorkingRoutes(state.workingRoutes),
        screenshots: [],
      };

  const nextRounds = [...rounds.filter((entry) => entry.round !== target), record].sort(
    (a, b) => a.round - b.round,
  );

  const completed = nextRounds.filter((entry) => entry.round >= 1 && entry.round <= target);
  const filesChanged = [];
  for (const entry of completed) {
    for (const file of entry.filesChanged) {
      if (!filesChanged.includes(file)) filesChanged.push(file);
    }
  }
  const approvedCommitSha = record.commitSha || gitInfo.headSha || 'unknown';
  const branch = record.branch || gitInfo.branch || 'unknown';
  const message =
    'UI approved! You may now implement the backend/wiring (apps/server/, API/DB) so the approved UI works end-to-end, then run `pnpm check` and `pnpm e2e`.';

  const lines = [
    `# Review round ${target} approved`,
    '',
    `- Branch: \`${branch}\``,
    `- Approved commit: \`${approvedCommitSha}\``,
    `- Approved at: ${approvedAt}`,
    `- Rounds completed: ${completed.length} (${completed.map((entry) => entry.round).join(', ')})`,
    '',
    '## Files changed',
    '',
    ...(filesChanged.length > 0
      ? filesChanged.map((file) => `- \`${file}\``)
      : ['_(none recorded)_']),
    '',
    '## Developer note',
    '',
    note || '_(none)_',
    '',
    '## Next steps (backend)',
    '',
    message,
    '',
  ];
  const prSummary = lines.join('\n');
  const prSummaryPath = roundRelPath(target, 'pr-summary.md');

  ensureReviewDir(repoRoot);
  mkdirSync(roundDir(repoRoot, target), { recursive: true });
  writeTextAtomic(path.join(roundDir(repoRoot, target), 'pr-summary.md'), prSummary);

  record.prSummaryPath = prSummaryPath;
  const finalRounds = [...nextRounds.filter((entry) => entry.round !== target), record].sort(
    (a, b) => a.round - b.round,
  );

  const nextState = {
    ...state,
    status: 'approved',
    locked: false,
    workingRoutes: [],
    round: target,
    approvedRound: target,
    updatedAt: approvedAt,
    branch: gitInfo.branch,
    headSha: gitInfo.headSha,
  };

  writeRounds(repoRoot, finalRounds);
  writeState(repoRoot, nextState);
  writeJsonAtomic(path.join(getReviewDir(repoRoot), 'draft.json'), emptyDraft(target + 1));

  return { round: target, state: nextState, prSummaryPath, prSummary, message };
}

/** Removes now-empty parent directories after a file deletion (best effort). */
function pruneEmptyDirs(repoRoot, absoluteDir) {
  const root = path.resolve(repoRoot);
  let current = path.resolve(absoluteDir);
  while (current !== root && current.startsWith(root + path.sep)) {
    try {
      rmSync(current, { recursive: false });
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

/**
 * Non-destructively reverts the working tree to an earlier round's commit
 * as a NEW checkpoint commit on the current feature branch: tracked files
 * added after the target are removed, target contents are restored, and
 * the result is staged and committed (`chore(review): revert UI to round
 * N`). Refuses on main/master and on a dirty tree.
 */
export function revertToRound(repoRoot, targetRound) {
  const gitInfo = getGitInfo(repoRoot);
  if (gitInfo.isMainBranch) {
    throw new Error(
      `Refusing to revert UI on '${gitInfo.branch}'. Switch to a feature branch (e.g. git checkout -b feat/...) before reverting to an earlier review round.`,
    );
  }
  if (!gitInfo.isClean) {
    throw new Error(
      'Refusing to revert UI with uncommitted changes. Commit or stash your work (or run `pnpm review ready`) before reverting to an earlier review round.',
    );
  }

  const rounds = readRounds(repoRoot);
  const state = readState(repoRoot);
  const target = rounds.find((record) => record.round === Number(targetRound) && record.commitSha);
  if (!target) {
    throw new Error(
      `Round ${targetRound} not found (or has no checkpoint commit to revert to). Run \`pnpm review history\` to list rounds.`,
    );
  }
  const targetSha = target.commitSha;
  const existsStatus = gitStatus(repoRoot, ['cat-file', '-e', `${targetSha}^{commit}`]);
  if (existsStatus !== 0) {
    throw new Error(
      `Round ${targetRound} commit ${targetSha} is not present in this repo; cannot revert to it.`,
    );
  }

  const preRevertHead = gitInfo.headSha;

  const trackedNow = (gitOut(repoRoot, ['ls-files']) ?? '')
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim() !== '' && line !== REVIEW_DIR_NAME && !line.startsWith(`${REVIEW_DIR_NAME}/`),
    );
  const targetFiles = new Set(
    (gitOut(repoRoot, ['ls-tree', '-r', '--name-only', targetSha]) ?? '')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== ''),
  );
  for (const file of trackedNow) {
    if (!targetFiles.has(file)) {
      const absolute = path.join(repoRoot, file);
      rmSync(absolute, { force: true });
      pruneEmptyDirs(repoRoot, path.dirname(absolute));
    }
  }

  git(repoRoot, ['checkout', targetSha, '--', '.']);
  git(repoRoot, ['add', '-A']);
  gitOut(repoRoot, ['reset', '-q', '--', '.dev-review']);
  const stagedStatus = gitStatus(repoRoot, ['diff', '--cached', '--quiet']);
  if (stagedStatus !== 0) {
    git(repoRoot, ['commit', '-m', `chore(review): revert UI to round ${targetRound}`]);
  }

  const afterGit = getGitInfo(repoRoot);
  const newRoundNum = Math.max(state.round, maxRoundIn(rounds)) + 1;
  const { diffStat, filesChanged } = computeDiff(repoRoot, preRevertHead, afterGit.headSha);
  const record = {
    round: newRoundNum,
    createdAt: nowIso(),
    agent: state.agent,
    summary: `Reverted to round ${targetRound}`,
    branch: afterGit.branch,
    commitSha: afterGit.headSha,
    parentSha: preRevertHead,
    diffStat,
    filesChanged,
    status: 'ready',
    feedbackJsonPath: null,
    feedbackMdPath: null,
    prSummaryPath: null,
    approvedAt: null,
    revertedFromRound: Number(targetRound),
    workingRoutes: [],
    screenshots: [],
  };
  const nextRounds = [...rounds, record].sort((a, b) => a.round - b.round);
  const nextState = {
    ...state,
    status: 'ready',
    locked: false,
    workingRoutes: [],
    round: newRoundNum,
    summary: record.summary,
    updatedAt: nowIso(),
    branch: afterGit.branch,
    headSha: afterGit.headSha,
  };

  ensureReviewDir(repoRoot);
  writeRounds(repoRoot, nextRounds);
  writeState(repoRoot, nextState);

  return {
    newRound: newRoundNum,
    commitSha: afterGit.headSha,
    state: nextState,
    rounds: nextRounds,
  };
}

/**
 * Diff for one round: record metadata plus the full patch between parent
 * and checkpoint commits, capped at 200 lines.
 */
export function getRoundDiff(repoRoot, roundNum) {
  const rounds = readRounds(repoRoot);
  const record = rounds.find((entry) => entry.round === Number(roundNum));
  if (!record) {
    throw new Error(`Round ${roundNum} not found. Run \`pnpm review history\` to list rounds.`);
  }
  let diffText = '';
  if (record.parentSha && record.commitSha && record.parentSha !== record.commitSha) {
    const patch = gitOut(repoRoot, ['diff', record.parentSha, record.commitSha]) ?? '';
    diffText = patch.split(/\r?\n/).slice(0, MAX_DIFF_LINES).join('\n');
  }
  return {
    round: record.round,
    commitSha: record.commitSha,
    parentSha: record.parentSha,
    diffStat: record.diffStat,
    filesChanged: record.filesChanged,
    diffText,
  };
}

/** Absolute path of the design-concepts data directory for a repo root. */
function conceptsRoot(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'concepts');
}

function conceptsPath(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'concepts.json');
}

function normalizeConceptTarget(value) {
  return VALID_CONCEPT_TARGETS.includes(value) ? value : 'redesign';
}

function normalizeConceptEngine(value) {
  return CONCEPT_ENGINES.has(value) ? value : 'both';
}

function conceptEngineLabel(engine) {
  const normalized = normalizeConceptEngine(engine);
  if (normalized === 'neon-high') return 'Gemini 4 Neon (High)';
  if (normalized === 'nano-banana') return 'Nano Banana';
  return 'Both (Gemini 4 Neon High + Nano Banana)';
}

function formatConceptTarget(concepts) {
  return concepts?.target === 'new_page'
    ? 'Design a new page'
    : `Redesign current page (${concepts?.route ?? '/'})`;
}

function defaultConcepts() {
  return {
    id: null,
    status: 'idle',
    target: 'redesign',
    iteration: 0,
    route: '/',
    theme: 'light',
    engine: 'both',
    prompt: '',
    feedback: '',
    preferredOption: null,
    selectedOption: null,
    selectionNote: '',
    options: [],
    partialOptions: [],
    history: [],
    agent: null,
    updatedAt: nowIso(),
  };
}

function normalizeConceptOptionNumber(value) {
  return CONCEPT_OPTION_INDEXES.includes(value) ? value : null;
}

function normalizeConceptOption(raw) {
  if (!isPlainObject(raw)) return null;
  const index = normalizeConceptOptionNumber(toFiniteNumber(raw.index));
  if (index === null) return null;
  if (typeof raw.imagePath !== 'string' || raw.imagePath.trim() === '') return null;
  return {
    index,
    title: typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title : `Option ${index}`,
    description: typeof raw.description === 'string' ? raw.description : '',
    imagePath: raw.imagePath,
  };
}

function normalizeConceptOptions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => normalizeConceptOption(entry))
    .filter((entry) => entry !== null)
    .sort((a, b) => a.index - b.index);
}

function normalizeConceptHistoryEntry(raw) {
  if (!isPlainObject(raw)) return null;
  const iteration = toFiniteNumber(raw.iteration);
  if (iteration === null) return null;
  return {
    iteration,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    feedback: typeof raw.feedback === 'string' && raw.feedback !== '' ? raw.feedback : null,
    preferredOption: normalizeConceptOptionNumber(raw.preferredOption),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt !== '' ? raw.createdAt : nowIso(),
    options: normalizeConceptOptions(raw.options),
  };
}

function normalizeConcepts(raw) {
  const base = defaultConcepts();
  if (!isPlainObject(raw)) return base;
  const iteration = toFiniteNumber(raw.iteration);
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : null,
    status: VALID_CONCEPT_STATUSES.includes(raw.status) ? raw.status : 'idle',
    target: normalizeConceptTarget(raw.target),
    iteration: iteration !== null && iteration >= 0 ? Math.trunc(iteration) : 0,
    route: typeof raw.route === 'string' && raw.route !== '' ? raw.route : '/',
    theme: raw.theme === 'dark' ? 'dark' : 'light',
    engine: normalizeConceptEngine(raw.engine),
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    feedback: typeof raw.feedback === 'string' ? raw.feedback : '',
    preferredOption: normalizeConceptOptionNumber(raw.preferredOption),
    selectedOption: normalizeConceptOptionNumber(raw.selectedOption),
    selectionNote: typeof raw.selectionNote === 'string' ? raw.selectionNote : '',
    options: normalizeConceptOptions(raw.options),
    partialOptions: normalizeConceptOptions(raw.partialOptions),
    history: Array.isArray(raw.history)
      ? raw.history
          .map((entry) => normalizeConceptHistoryEntry(entry))
          .filter((entry) => entry !== null)
      : [],
    agent: typeof raw.agent === 'string' && raw.agent !== '' ? raw.agent : null,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt !== '' ? raw.updatedAt : base.updatedAt,
  };
}

/**
 * Reads `.dev-review/concepts.json`, normalized with safe idle defaults
 * when the file is missing or corrupt.
 */
export function readConcepts(repoRoot) {
  const raw = readJsonFile(conceptsPath(repoRoot), null);
  return normalizeConcepts(raw);
}

function writeConcepts(repoRoot, concepts) {
  writeJsonAtomic(conceptsPath(repoRoot), concepts);
}

function conceptArgOf(value) {
  return isPlainObject(value) ? value : {};
}

/**
 * Reads the design-concepts system prompt, trimmed. Prefers
 * `<repoRoot>/scripts/dev-review-concepts-system-prompt.md`; when that
 * file does not exist (e.g. in temporary test directories), falls back
 * to the prompt shipped beside this module. Returns `''` when unreadable.
 */
export function readDesignConceptsSystemPrompt(repoRoot) {
  const candidates = [];
  if (typeof repoRoot === 'string' && repoRoot !== '') {
    candidates.push(path.join(repoRoot, DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH));
  }
  try {
    candidates.push(
      fileURLToPath(new URL('./dev-review-concepts-system-prompt.md', import.meta.url)),
    );
  } catch {
    // No fallback available; the primary candidate (if any) still applies.
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, 'utf8').trim();
      }
    } catch {
      return '';
    }
  }
  return '';
}

function buildConceptRequestMarkdown(concepts, systemPrompt) {
  const lines = [`# Design concepts request — iteration ${concepts.iteration}`, ''];
  if (concepts.id) lines.push(`- Session: \`${concepts.id}\``);
  lines.push(
    `- Iteration: ${concepts.iteration}`,
    `- Route: \`${concepts.route}\``,
    `- Theme: ${concepts.theme}`,
    `- Engine: ${conceptEngineLabel(concepts.engine)}`,
    `- Target: ${formatConceptTarget(concepts)}`,
    `- Status: ${concepts.status}`,
    `- System prompt: \`${DESIGN_CONCEPTS_SYSTEM_PROMPT_REL_PATH}\``,
    '',
    '## Prompt',
    '',
    concepts.prompt !== '' ? concepts.prompt : '_(empty)_',
    '',
  );
  if (typeof concepts.feedback === 'string' && concepts.feedback !== '') {
    lines.push(
      '## Latest feedback',
      '',
      concepts.feedback,
      '',
      `- Preferred option: ${
        concepts.preferredOption !== null ? String(concepts.preferredOption) : '_(none given)_'
      }`,
      '',
    );
  }
  if (Array.isArray(concepts.options) && concepts.options.length > 0) {
    lines.push('## Previous options', '');
    for (const option of concepts.options) {
      const detail = option.description !== '' ? ` — ${option.description}` : '';
      lines.push(`- Option ${option.index}: \`${option.imagePath}\` — ${option.title}${detail}`);
    }
    lines.push('');
  }
  if (typeof systemPrompt === 'string' && systemPrompt.trim() !== '') {
    lines.push('## Design System Prompt', '', systemPrompt.trim(), '');
  }
  return `${lines.join('\n')}\n`;
}

function buildConceptSelectionMarkdown(concepts, selectedOption) {
  const lines = [
    '# Design concept selected',
    '',
    `- Iteration: ${concepts.iteration}`,
    `- Route: \`${concepts.route}\``,
    `- Theme: ${concepts.theme}`,
    `- Target: ${formatConceptTarget(concepts)}`,
    `- Selected option: ${concepts.selectedOption}`,
    `- Title: ${selectedOption ? selectedOption.title : ''}`,
    `- Image: \`${selectedOption ? selectedOption.imagePath : ''}\``,
    '',
    '## Description',
    '',
    selectedOption && selectedOption.description !== '' ? selectedOption.description : '_(none)_',
    '',
    '## Prompt',
    '',
    concepts.prompt !== '' ? concepts.prompt : '_(empty)_',
    '',
    '## Selection note',
    '',
    concepts.selectionNote !== '' ? concepts.selectionNote : '_(none)_',
    '',
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Starts a new design-concepts session: stores the user's prompt/route/
 * theme at iteration 1 with status `requested` and writes
 * `.dev-review/concepts/request.md` for the waiting agent.
 */
export function requestDesignConcepts(repoRoot, input = {}) {
  const source = conceptArgOf(input);
  if (typeof source.prompt !== 'string' || source.prompt.trim() === '') {
    throw new Error('Design concepts prompt must be a non-empty string.');
  }
  const concepts = {
    id: randomBytes(8).toString('hex'),
    status: 'requested',
    target: normalizeConceptTarget(source.target),
    iteration: 1,
    route:
      typeof source.route === 'string' && source.route.trim() !== '' ? source.route.trim() : '/',
    theme: source.theme === 'dark' ? 'dark' : 'light',
    engine: normalizeConceptEngine(source.engine),
    prompt: source.prompt.trim(),
    feedback: '',
    preferredOption: null,
    selectedOption: null,
    selectionNote: '',
    options: [],
    partialOptions: [],
    history: [],
    agent: null,
    updatedAt: nowIso(),
  };
  mkdirSync(conceptsRoot(repoRoot), { recursive: true });
  writeTextAtomic(
    path.join(conceptsRoot(repoRoot), 'request.md'),
    buildConceptRequestMarkdown(concepts, readDesignConceptsSystemPrompt(repoRoot)),
  );
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

const CONCEPT_DATA_URL_EXTENSIONS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/webp', '.webp'],
]);

function decodeConceptDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  const header = dataUrl.slice(0, comma);
  if (!header.includes(';base64')) return null;
  const mime = header.slice('data:'.length).split(';')[0].trim().toLowerCase();
  const extension = CONCEPT_DATA_URL_EXTENSIONS.get(mime);
  if (!extension) return null;
  try {
    const buffer = Buffer.from(dataUrl.slice(comma + 1), 'base64');
    return buffer.length > 0 ? { buffer, extension } : null;
  } catch {
    return null;
  }
}

/**
 * Publishes exactly 3 design-concept screenshots: copies each source
 * image into `.dev-review/concepts/iter-<n>/option-<idx>.<ext>`, marks
 * the session `ready`, and appends the iteration to `history`.
 */
export function submitDesignConcepts(repoRoot, input = {}) {
  const source = conceptArgOf(input);
  const rawOptions = source.options;
  if (!Array.isArray(rawOptions) || rawOptions.length !== 3) {
    throw new Error('submitDesignConcepts requires exactly 3 options.');
  }
  const current = readConcepts(repoRoot);
  const iteration = Math.max(1, current.iteration);

  const prepared = rawOptions.map((rawItem, offset) => {
    const index = offset + 1;
    const item =
      typeof rawItem === 'string' ? { filePath: rawItem } : isPlainObject(rawItem) ? rawItem : null;
    if (item === null) {
      throw new Error(`Design concept option ${index} must be an object with a filePath.`);
    }
    const title =
      typeof item.title === 'string' && item.title.trim() !== '' ? item.title : `Option ${index}`;
    const description = typeof item.description === 'string' ? item.description : '';

    const dataUrl =
      typeof item.dataUrl === 'string' && item.dataUrl !== ''
        ? item.dataUrl
        : typeof item.data === 'string' && item.data !== ''
          ? item.data
          : null;
    if (dataUrl !== null) {
      const decoded = decodeConceptDataUrl(dataUrl);
      if (decoded === null) {
        throw new Error(
          `Design concept option ${index} has an unsupported data URL: only base64 PNG, JPEG and WebP images are allowed.`,
        );
      }
      return { index, title, description, buffer: decoded.buffer, extension: decoded.extension };
    }

    const filePath =
      typeof item.filePath === 'string' && item.filePath !== ''
        ? item.filePath
        : typeof item.path === 'string' && item.path !== ''
          ? item.path
          : typeof item.imagePath === 'string' && item.imagePath !== ''
            ? item.imagePath
            : null;
    if (filePath === null) {
      throw new Error(`Design concept option ${index} requires a filePath (or a dataUrl).`);
    }
    const extension = path.extname(filePath).toLowerCase();
    if (!CONCEPT_IMAGE_EXTENSIONS.has(extension)) {
      throw new Error(
        `Design concept option ${index} has unsupported extension "${extension || '(none)'}": only .png, .jpg, .jpeg and .webp images are allowed (${filePath}).`,
      );
    }
    const normalizedRaw = filePath.replace(/\\/g, '/');
    const sourceAbs = path.isAbsolute(filePath)
      ? path.resolve(filePath)
      : path.join(repoRoot, normalizedRaw);
    if (!existsSync(sourceAbs) || !statSync(sourceAbs).isFile()) {
      throw new Error(`Design concept option ${index} file not found: ${filePath}.`);
    }
    return { index, title, description, sourceAbs, extension };
  });

  const iterDir = path.join(conceptsRoot(repoRoot), `iter-${iteration}`);
  mkdirSync(iterDir, { recursive: true });
  const options = prepared.map((entry) => {
    const destAbs = path.join(iterDir, `option-${entry.index}${entry.extension}`);
    if (entry.buffer) {
      writeFileSync(destAbs, entry.buffer);
    } else if (path.resolve(entry.sourceAbs) !== path.resolve(destAbs)) {
      copyFileSync(entry.sourceAbs, destAbs);
    }
    return {
      index: entry.index,
      title: entry.title,
      description: entry.description,
      imagePath: `.dev-review/concepts/iter-${iteration}/option-${entry.index}${entry.extension}`,
    };
  });

  const historyEntry = {
    iteration,
    prompt: current.prompt,
    feedback: current.feedback !== '' ? current.feedback : null,
    preferredOption: current.preferredOption ?? null,
    createdAt: nowIso(),
    options: options.map((option) => ({ ...option })),
  };
  const history = [
    ...current.history.filter((entry) => entry.iteration !== iteration),
    historyEntry,
  ];
  const agent =
    typeof source.agent === 'string' && source.agent !== ''
      ? source.agent
      : (current.agent ?? null);
  const concepts = {
    ...current,
    status: 'ready',
    iteration,
    options,
    partialOptions: [],
    history,
    agent,
    updatedAt: nowIso(),
  };
  writeConcepts(repoRoot, concepts);
  // Auto-publish every written option into the Gallery.
  for (const entry of options) {
    addGalleryItem(repoRoot, {
      imagePath: entry.imagePath,
      caption: entry.title || '',
      route: concepts.route || null,
      source: 'concepts',
      agent: concepts.agent,
    });
  }
  return { concepts };
}

/**
 * Publishes a single design-concept slot (option 1, 2 or 3) as soon as
 * its screenshot is ready. While fewer than 3 slots exist for the
 * current iteration the session stays `requested`/`regenerating` and
 * the ready slots live on `partialOptions`; publishing the last slot
 * flips the session to `ready`, moves the sorted slots to `options`
 * and appends the iteration to `history` (same as
 * `submitDesignConcepts`).
 */
export function submitDesignConceptSlot(repoRoot, input = {}) {
  const source = conceptArgOf(input);
  const index = source.index;
  if (!CONCEPT_OPTION_INDEXES.includes(index)) {
    throw new Error('Design concept option index must be 1, 2 or 3.');
  }
  const title =
    typeof source.title === 'string' && source.title.trim() !== ''
      ? source.title
      : `Option ${index}`;
  const description = typeof source.description === 'string' ? source.description : '';

  const current = readConcepts(repoRoot);
  const iteration = Math.max(1, current.iteration || 1);

  // Resolve the image exactly like submitDesignConcepts: a base64 data
  // URL (via `dataUrl`/`data`, or an `image` starting with `data:`) or a
  // .png/.jpg/.jpeg/.webp file (`image`, `filePath`, `path`,
  // `imagePath`).
  const dataUrl =
    typeof source.dataUrl === 'string' && source.dataUrl !== ''
      ? source.dataUrl
      : typeof source.data === 'string' && source.data !== ''
        ? source.data
        : typeof source.image === 'string' && source.image.startsWith('data:')
          ? source.image
          : null;
  let prepared;
  if (dataUrl !== null) {
    const decoded = decodeConceptDataUrl(dataUrl);
    if (decoded === null) {
      throw new Error(
        `Design concept option ${index} has an unsupported data URL: only base64 PNG, JPEG and WebP images are allowed.`,
      );
    }
    prepared = { buffer: decoded.buffer, extension: decoded.extension };
  } else {
    const filePath =
      typeof source.image === 'string' && source.image !== ''
        ? source.image
        : typeof source.filePath === 'string' && source.filePath !== ''
          ? source.filePath
          : typeof source.path === 'string' && source.path !== ''
            ? source.path
            : typeof source.imagePath === 'string' && source.imagePath !== ''
              ? source.imagePath
              : null;
    if (filePath === null) {
      throw new Error(`Design concept option ${index} requires an image filePath (or a dataUrl).`);
    }
    const extension = path.extname(filePath).toLowerCase();
    if (!CONCEPT_IMAGE_EXTENSIONS.has(extension)) {
      throw new Error(
        `Design concept option ${index} has unsupported extension "${extension || '(none)'}": only .png, .jpg, .jpeg and .webp images are allowed (${filePath}).`,
      );
    }
    const normalizedRaw = filePath.replace(/\\/g, '/');
    const sourceAbs = path.isAbsolute(filePath)
      ? path.resolve(filePath)
      : path.join(repoRoot, normalizedRaw);
    if (!existsSync(sourceAbs) || !statSync(sourceAbs).isFile()) {
      throw new Error(`Design concept option ${index} file not found: ${filePath}.`);
    }
    prepared = { sourceAbs, extension };
  }

  const iterDir = path.join(conceptsRoot(repoRoot), `iter-${iteration}`);
  mkdirSync(iterDir, { recursive: true });
  const destAbs = path.join(iterDir, `option-${index}${prepared.extension}`);
  if (prepared.buffer) {
    writeFileSync(destAbs, prepared.buffer);
  } else if (path.resolve(prepared.sourceAbs) !== path.resolve(destAbs)) {
    copyFileSync(prepared.sourceAbs, destAbs);
  }
  const relativePath = `.dev-review/concepts/iter-${iteration}/option-${index}${prepared.extension}`;
  const newOption = { index, title, description, imagePath: relativePath };

  const agent =
    typeof source.agent === 'string' && source.agent !== ''
      ? source.agent
      : (current.agent ?? null);

  // Auto-publish only this newly written slot into the Gallery. Doing it
  // here (before the completion branch) means finishing the set on slot 3
  // never re-adds slots 1 and 2.
  addGalleryItem(repoRoot, {
    imagePath: relativePath,
    caption: title || '',
    route: current.route || null,
    source: 'concepts',
    agent,
  });

  // Start from the current iteration's already-published slots so
  // previous-iteration options are never mixed into this iteration.
  let baseOptions = [];
  if (current.status === 'requested' || current.status === 'regenerating') {
    if (Array.isArray(current.partialOptions) && current.partialOptions.length > 0) {
      baseOptions = current.partialOptions.map((option) => ({ ...option }));
    } else {
      const prefix = `.dev-review/concepts/iter-${iteration}/`;
      baseOptions = (Array.isArray(current.options) ? current.options : [])
        .filter(
          (option) => typeof option.imagePath === 'string' && option.imagePath.startsWith(prefix),
        )
        .map((option) => ({ ...option }));
    }
  }
  const merged = [...baseOptions.filter((option) => option.index !== index), newOption].sort(
    (a, b) => a.index - b.index,
  );

  if (merged.length >= 3) {
    // All slots present: publish exactly like submitDesignConcepts.
    const options = CONCEPT_OPTION_INDEXES.map(
      (slotIndex) => merged.find((option) => option.index === slotIndex) ?? newOption,
    );
    const historyEntry = {
      iteration,
      prompt: current.prompt,
      feedback: current.feedback !== '' ? current.feedback : null,
      preferredOption: current.preferredOption ?? null,
      createdAt: nowIso(),
      options: options.map((option) => ({ ...option })),
    };
    const history = [
      ...current.history.filter((entry) => entry.iteration !== iteration),
      historyEntry,
    ];
    const concepts = {
      ...current,
      status: 'ready',
      iteration,
      options,
      partialOptions: [],
      history,
      agent,
      updatedAt: nowIso(),
    };
    writeConcepts(repoRoot, concepts);
    return { concepts };
  }

  const concepts = {
    ...current,
    status: current.status === 'regenerating' ? 'regenerating' : 'requested',
    iteration,
    partialOptions: merged,
    agent,
    updatedAt: nowIso(),
  };
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

/**
 * Records regeneration feedback: bumps the iteration, flips the session
 * to `regenerating` (keeping the previous options/history intact), and
 * refreshes `request.md` with the prompt, feedback and previous paths.
 */
export function submitConceptFeedback(repoRoot, input = {}) {
  const source = conceptArgOf(input);
  if (typeof source.feedback !== 'string' || source.feedback.trim() === '') {
    throw new Error('Design concept feedback must be a non-empty string.');
  }
  const preferredOption = source.preferredOption === undefined ? null : source.preferredOption;
  if (preferredOption !== null && !CONCEPT_OPTION_INDEXES.includes(preferredOption)) {
    throw new Error('Design concept preferredOption must be 1, 2 or 3 (or null).');
  }
  const current = readConcepts(repoRoot);
  const concepts = {
    ...current,
    status: 'regenerating',
    iteration: Math.max(1, current.iteration) + 1,
    engine: source.engine !== undefined ? normalizeConceptEngine(source.engine) : current.engine,
    feedback: source.feedback.trim(),
    preferredOption: preferredOption ?? null,
    selectedOption: null,
    partialOptions: [],
    updatedAt: nowIso(),
  };
  mkdirSync(conceptsRoot(repoRoot), { recursive: true });
  writeTextAtomic(
    path.join(conceptsRoot(repoRoot), 'request.md'),
    buildConceptRequestMarkdown(concepts, readDesignConceptsSystemPrompt(repoRoot)),
  );
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

/**
 * Marks one published option as selected and writes
 * `.dev-review/concepts/selection.md` with its details and the note.
 */
export function selectDesignConcept(repoRoot, input = {}) {
  const source = conceptArgOf(input);
  const option = source.option;
  if (!CONCEPT_OPTION_INDEXES.includes(option)) {
    throw new Error('Selected design concept option must be 1, 2 or 3.');
  }
  const current = readConcepts(repoRoot);
  const selected = current.options.find((entry) => entry.index === option);
  if (!selected) {
    throw new Error(
      `Design concept option ${option} does not exist; publish 3 options before selecting one.`,
    );
  }
  const concepts = {
    ...current,
    status: 'selected',
    selectedOption: option,
    selectionNote: String(source.note ?? '').trim(),
    updatedAt: nowIso(),
  };
  mkdirSync(conceptsRoot(repoRoot), { recursive: true });
  writeTextAtomic(
    path.join(conceptsRoot(repoRoot), 'selection.md'),
    buildConceptSelectionMarkdown(concepts, selected),
  );
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

/** Cancels the design-concepts session, keeping its history/options. */
export function cancelDesignConcepts(repoRoot) {
  const current = readConcepts(repoRoot);
  const concepts = { ...current, status: 'cancelled', partialOptions: [], updatedAt: nowIso() };
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

/** Resets `concepts.json` back to the default idle state. */
export function resetDesignConcepts(repoRoot) {
  const concepts = defaultConcepts();
  writeConcepts(repoRoot, concepts);
  return { concepts };
}

/** Absolute path of the Gallery image directory for a repo root. */
function galleryRoot(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'gallery');
}

/** Absolute path of `.dev-review/gallery.json` for a repo root. */
function galleryFilePath(repoRoot) {
  return path.join(getReviewDir(repoRoot), 'gallery.json');
}

/**
 * Normalizes a Gallery route: a non-empty string gains a leading `/`
 * when missing; anything else becomes `null`.
 */
function normalizeGalleryRoute(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function normalizeGalleryAgent(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function normalizeGalleryItem(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim() === '') return null;
  if (typeof raw.imagePath !== 'string' || raw.imagePath.trim() === '') return null;
  return {
    id: raw.id.trim(),
    caption:
      typeof raw.caption === 'string'
        ? raw.caption
        : typeof raw.title === 'string'
          ? raw.title
          : '',
    imagePath: raw.imagePath,
    route: normalizeGalleryRoute(raw.route),
    source: raw.source === 'concepts' ? 'concepts' : 'agent',
    agent: normalizeGalleryAgent(raw.agent),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt !== '' ? raw.createdAt : nowIso(),
  };
}

function galleryItemNumber(id) {
  const match = /^G(\d+)$/i.exec(typeof id === 'string' ? id.trim() : '');
  return match ? Number(match[1]) : null;
}

/**
 * Reads `.dev-review/gallery.json` as `{ nextNumber, items }` normalized.
 * A missing or unreadable file yields `{ nextNumber: 1, items: [] }`.
 * `nextNumber` is monotonic: it only ever moves forward (reset to 1 by
 * `clearGallery`), so deleted `G<n>` ids are never reused.
 */
function readGalleryData(repoRoot) {
  const raw = readJsonFile(galleryFilePath(repoRoot), null);
  if (!isPlainObject(raw)) return { nextNumber: 1, items: [] };
  const items = Array.isArray(raw.items)
    ? raw.items.map((entry) => normalizeGalleryItem(entry)).filter((entry) => entry !== null)
    : [];
  const parsedNext = toFiniteNumber(raw.nextNumber);
  const nextNumber = parsedNext !== null && parsedNext >= 1 ? Math.trunc(parsedNext) : 1;
  return { nextNumber, items };
}

/**
 * Reads the saved Gallery items (newest first) from
 * `.dev-review/gallery.json`. Returns `[]` when missing or unreadable.
 */
export function readGallery(repoRoot) {
  return readGalleryData(repoRoot).items;
}

function writeGallery(repoRoot, data) {
  writeJsonAtomic(galleryFilePath(repoRoot), {
    nextNumber: data.nextNumber,
    items: data.items,
  });
}

/**
 * Adds one image to the Gallery: validates and copies it into
 * `.dev-review/gallery/G<n>-<timestamp>.<ext>`, assigns the next
 * monotonic `G<n>` id, prepends the item, and persists it atomically.
 * Returns `{ item, items }` with the items newest first.
 */
export function addGalleryItem(repoRoot, input = {}) {
  const source = isPlainObject(input) ? input : {};
  const imagePathRaw =
    typeof source.imagePath === 'string' && source.imagePath !== ''
      ? source.imagePath
      : typeof source.filePath === 'string' && source.filePath !== ''
        ? source.filePath
        : typeof source.path === 'string' && source.path !== ''
          ? source.path
          : typeof source.image === 'string' && source.image !== ''
            ? source.image
            : null;
  if (imagePathRaw === null) {
    throw new Error(
      'Gallery item requires an imagePath (path to a .png, .jpg, .jpeg or .webp image).',
    );
  }
  const extension = path.extname(imagePathRaw).toLowerCase();
  if (!CONCEPT_IMAGE_EXTENSIONS.has(extension)) {
    throw new Error(
      `Gallery item has unsupported extension "${extension || '(none)'}": only .png, .jpg, .jpeg and .webp images are allowed (${imagePathRaw}).`,
    );
  }
  const normalizedRaw = imagePathRaw.replace(/\\/g, '/');
  const sourceAbs = path.isAbsolute(imagePathRaw)
    ? path.resolve(imagePathRaw)
    : path.join(repoRoot, normalizedRaw);
  if (!existsSync(sourceAbs) || !statSync(sourceAbs).isFile()) {
    throw new Error(`Gallery item file not found: ${imagePathRaw}.`);
  }

  const caption =
    typeof source.caption === 'string' && source.caption.trim() !== ''
      ? source.caption.trim()
      : typeof source.title === 'string'
        ? source.title.trim()
        : '';

  const data = readGalleryData(repoRoot);
  const maxExisting = data.items.reduce((max, item) => {
    const num = galleryItemNumber(item.id);
    return num !== null ? Math.max(max, num) : max;
  }, 0);
  const num = Math.max(data.nextNumber, maxExisting + 1, 1);

  mkdirSync(galleryRoot(repoRoot), { recursive: true });
  const fileName = `G${num}-${Date.now()}${extension}`;
  const destAbs = path.join(galleryRoot(repoRoot), fileName);
  if (path.resolve(sourceAbs) !== path.resolve(destAbs)) {
    copyFileSync(sourceAbs, destAbs);
  }

  const item = {
    id: `G${num}`,
    caption,
    imagePath: `.dev-review/gallery/${fileName}`,
    route: normalizeGalleryRoute(source.route),
    source: source.source === 'concepts' ? 'concepts' : 'agent',
    agent: normalizeGalleryAgent(source.agent),
    createdAt: nowIso(),
  };
  const items = [item, ...data.items];
  writeGallery(repoRoot, { nextNumber: num + 1, items });
  return { item, items };
}

/**
 * Best-effort deletion of a Gallery image file. Only paths that resolve
 * strictly inside `.dev-review/gallery/` are removed.
 */
function deleteGalleryImageFile(repoRoot, imagePath) {
  if (typeof imagePath !== 'string' || imagePath.trim() === '') return;
  try {
    const galleryDir = path.resolve(galleryRoot(repoRoot));
    const normalized = imagePath.replace(/\\/g, '/');
    const candidate = path.isAbsolute(imagePath)
      ? path.resolve(imagePath)
      : path.join(repoRoot, ...normalized.split('/'));
    const resolved = path.resolve(candidate);
    const isWindows = process.platform === 'win32';
    const normalizedDir = isWindows ? galleryDir.toLowerCase() : galleryDir;
    const normalizedResolved = isWindows ? resolved.toLowerCase() : resolved;
    if (
      normalizedResolved === normalizedDir ||
      !normalizedResolved.startsWith(normalizedDir + path.sep)
    ) {
      return;
    }
    rmSync(resolved, { force: true });
  } catch {
    // Best effort: a locked or already-gone file must not block removal.
  }
}

/**
 * Removes one Gallery item by id (case-insensitive), keeping
 * `nextNumber` unchanged so ids are never reused, and deletes its
 * image file best-effort. Returns `{ removed, items }`.
 */
export function removeGalleryItem(repoRoot, id) {
  const target = String(id ?? '')
    .trim()
    .toLowerCase();
  const data = readGalleryData(repoRoot);
  if (target === '') return { removed: false, items: data.items };
  const index = data.items.findIndex((item) => item.id.toLowerCase() === target);
  if (index === -1) return { removed: false, items: data.items };
  const [removedItem] = data.items.splice(index, 1);
  deleteGalleryImageFile(repoRoot, removedItem.imagePath);
  writeGallery(repoRoot, { nextNumber: data.nextNumber, items: data.items });
  return { removed: true, items: data.items };
}

/**
 * Clears the Gallery: resets `gallery.json` to
 * `{ nextNumber: 1, items: [] }` and removes the files inside
 * `.dev-review/gallery/` best-effort. Returns `{ items: [] }`.
 */
export function clearGallery(repoRoot) {
  writeGallery(repoRoot, { nextNumber: 1, items: [] });
  try {
    const dir = galleryRoot(repoRoot);
    for (const entry of readdirSync(dir)) {
      rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
  } catch {
    // Best effort: a missing gallery dir simply means nothing to remove.
  }
  return { items: [] };
}

/**
 * Resolves a caller-supplied asset path strictly inside
 * `<repoRoot>/.dev-review/rounds/`, `<repoRoot>/.dev-review/concepts/`
 * or `<repoRoot>/.dev-review/gallery/`.
 * Accepts repo-relative forms starting with `.dev-review/rounds/` or
 * `rounds/`, a bare subpath under `rounds/`, and forms starting with
 * `.dev-review/concepts/` or `concepts/` under `concepts/` (likewise
 * `.dev-review/gallery/` or `gallery/` under `gallery/`). Rejects
 * absolute paths, `..` traversal, disallowed extensions (rounds:
 * `.png`/`.json`/`.md`; concepts also allows `.jpg`/`.jpeg`/`.webp`;
 * gallery allows only `.png`/`.jpg`/`.jpeg`/`.webp`), and symlink
 * escapes. Throws on any violation; returns the absolute resolved
 * path otherwise.
 */
export function resolveSafeAssetPath(repoRoot, relPath) {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    throw new Error('Unsafe review asset path: path is empty.');
  }
  if (
    path.isAbsolute(relPath) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(relPath) ||
    /^[a-zA-Z]:[\\/]/.test(relPath) ||
    relPath.startsWith('\\\\')
  ) {
    throw new Error(`Unsafe review asset path: absolute paths are not allowed (${relPath}).`);
  }
  const normalized = relPath.split(path.sep).join('/').replace(/\\/g, '/');
  const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.includes('..')) {
    throw new Error(
      `Unsafe review asset path: parent-directory traversal is not allowed (${relPath}).`,
    );
  }

  let subSegments = segments;
  let isConcepts = false;
  let isGallery = false;
  if (segments[0] === REVIEW_DIR_NAME && segments[1] === 'concepts') {
    subSegments = segments.slice(2);
    isConcepts = true;
  } else if (segments[0] === 'concepts') {
    subSegments = segments.slice(1);
    isConcepts = true;
  } else if (segments[0] === REVIEW_DIR_NAME && segments[1] === 'gallery') {
    subSegments = segments.slice(2);
    isGallery = true;
  } else if (segments[0] === 'gallery') {
    subSegments = segments.slice(1);
    isGallery = true;
  } else if (segments[0] === REVIEW_DIR_NAME && segments[1] === 'rounds') {
    subSegments = segments.slice(2);
  } else if (segments[0] === 'rounds') {
    subSegments = segments.slice(1);
  }
  const rootLabel = isConcepts
    ? '.dev-review/concepts/'
    : isGallery
      ? '.dev-review/gallery/'
      : '.dev-review/rounds/';
  if (subSegments.length === 0) {
    throw new Error(
      `Unsafe review asset path: path must name a file under ${rootLabel} (${relPath}).`,
    );
  }
  const fileName = subSegments[subSegments.length - 1];
  const extension = path.extname(fileName).toLowerCase();
  const allowedExtensions = isConcepts
    ? CONCEPTS_ASSET_EXTENSIONS
    : isGallery
      ? CONCEPT_IMAGE_EXTENSIONS
      : ALLOWED_ASSET_EXTENSIONS;
  if (!allowedExtensions.has(extension)) {
    const allowedLabel = isConcepts
      ? 'only .png, .jpg, .jpeg, .webp, .json and .md assets can be served'
      : isGallery
        ? 'only .png, .jpg, .jpeg and .webp assets can be served'
        : 'only .png, .json and .md assets can be served';
    throw new Error(`Unsafe review asset path: ${allowedLabel} (${relPath}).`);
  }

  const root = path.resolve(
    isConcepts ? conceptsRoot(repoRoot) : isGallery ? galleryRoot(repoRoot) : roundsRoot(repoRoot),
  );
  const resolved = path.resolve(root, ...subSegments);
  const isWindows = process.platform === 'win32';
  const normalizeForCompare = (value) => (isWindows ? value.toLowerCase() : value);
  const normalizedRoot = normalizeForCompare(root);
  const normalizedResolved = normalizeForCompare(resolved);
  if (
    normalizedResolved === normalizedRoot ||
    !normalizedResolved.startsWith(normalizedRoot + path.sep)
  ) {
    throw new Error(`Unsafe review asset path: path escapes ${rootLabel} (${relPath}).`);
  }

  if (existsSync(resolved)) {
    const realRoot = existsSync(root) ? realpathSync(root) : root;
    const realTarget = realpathSync(resolved);
    const normalizedRealRoot = normalizeForCompare(realRoot);
    const normalizedRealTarget = normalizeForCompare(realTarget);
    if (
      normalizedRealTarget !== normalizedRealRoot &&
      !normalizedRealTarget.startsWith(normalizedRealRoot + path.sep)
    ) {
      throw new Error(`Unsafe review asset path: symlink escapes ${rootLabel} (${relPath}).`);
    }
  }
  return resolved;
}
