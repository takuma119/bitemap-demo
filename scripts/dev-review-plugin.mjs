/**
 * Vite dev-server plugin for the dev-only UI review loop.
 *
 * `apply: 'serve'` keeps production builds completely untouched. While the
 * dev server runs it:
 *   - serves SSE at `GET /__dev-review/events`, broadcasting review state
 *     whenever `.dev-review/state.json`, `rounds.json`, or `draft.json`
 *     changes (fs.watch with debounce, plus a 1s mtime poll as a portable
 *     fallback), and a debounced `file-activity` pulse when app sources
 *     under `apps/web/src/` (outside `dev-phone/`) change;
 *   - exposes the REST surface under `/__dev-review/` (state, draft,
 *     unlock, feedback, approve, revert, diff, asset, screenshot, viewport,
 *     snapshot) that the dev-phone UI drives;
 *   - can capture a route screenshot with Playwright Chromium on demand,
 *     degrading gracefully to `{ ok: false, fallback: true }` when
 *     Playwright is unavailable.
 *
 * All watchers, intervals, and SSE streams are torn down when the Vite
 * HTTP server closes. Nothing here runs in production builds.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  watch,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import {
  approveRound,
  cancelDesignConcepts,
  clearGallery,
  ensureCommitVersion,
  getCommitPreviewDistDir,
  getGitInfo,
  getPreviewDistDir,
  getReviewDir,
  getRoundDiff,
  hasPreviewBuild,
  injectPreviewBootstrap,
  isValidCommitSha,
  prunePreviewBuilds,
  readConcepts,
  readDraft,
  readGallery,
  readListener,
  readRounds,
  readState,
  readViewport,
  recordRoundSnapshot,
  removeGalleryItem,
  requestDesignConcepts,
  resetDesignConcepts,
  resolveSafeAssetPath,
  revertToRound,
  saveDraft,
  saveViewport,
  selectDesignConcept,
  submitConceptFeedback,
  submitFeedback,
  unlockReview,
} from './dev-review-core.mjs';

const MAX_BODY_BYTES = 64 * 1024 * 1024;
const SCREENSHOT_TIMEOUT_MS = 20000;
const CAPTURE_FAILURE_COOLDOWN_MS = 30000;
const PREVIEW_FAILURE_COOLDOWN_MS = 30000;
const STATE_WATCH_DEBOUNCE_MS = 120;
const STATE_POLL_MS = 1000;
const FILE_ACTIVITY_DEBOUNCE_MS = 300;
const SSE_HEARTBEAT_MS = 15000;

/**
 * Whether `child` is `parent` itself or lives under it. Compares
 * case-insensitively on Windows so drive-letter casing differences
 * (`C:\` vs `c:\`) never cause false traversal rejections.
 */
function isPathInside(child, parent) {
  const isWindows = process.platform === 'win32';
  const normalizedChild = isWindows ? String(child).toLowerCase() : String(child);
  const normalizedParent = isWindows ? String(parent).toLowerCase() : String(parent);
  const prefix = normalizedParent.endsWith(path.sep)
    ? normalizedParent
    : normalizedParent + path.sep;
  return normalizedChild === normalizedParent || normalizedChild.startsWith(prefix);
}

let playwrightPromise = null;

/**
 * Loads Playwright (for opt-in screenshots), resolved from the e2e package
 * where `@playwright/test` is a direct dependency. pnpm's isolated linker
 * hides the transitive `playwright` package from `e2e/node_modules`, so
 * `@playwright/test` (which re-exports `chromium`) is tried first; bare
 * specifiers are tried last for non-pnpm layouts.
 */
function loadPlaywright(repoRoot) {
  if (!playwrightPromise) {
    playwrightPromise = (async () => {
      const e2eModules = path.join(repoRoot, 'e2e', 'node_modules');
      const attempts = [
        pathToFileURL(path.join(e2eModules, '@playwright', 'test', 'index.mjs')).href,
        pathToFileURL(path.join(e2eModules, 'playwright', 'index.mjs')).href,
        pathToFileURL(path.join(e2eModules, 'playwright-core', 'index.mjs')).href,
        'playwright',
        'playwright-core',
        '@playwright/test',
      ];
      const errors = [];
      for (const specifier of attempts) {
        try {
          const mod = await import(specifier);
          const pw = mod?.chromium ? mod : mod?.default;
          if (pw?.chromium) return pw;
          errors.push(`${specifier}: no chromium export`);
        } catch (error) {
          errors.push(`${specifier}: ${error?.code ?? error?.message ?? String(error)}`);
        }
      }
      throw new Error(`Playwright is not available (${errors.join('; ')})`);
    })();
    playwrightPromise.catch(() => {
      playwrightPromise = null;
    });
  }
  return playwrightPromise;
}

/**
 * Captures `http://127.0.0.1:<webPort><route>?raw=1` at 402x874 and returns
 * a PNG data URL. Throws on any failure; callers turn that into the
 * graceful `{ ok: false, fallback: true }` response.
 */
async function captureScreenshot(repoRoot, webPort, route, theme, cookieHeader = '') {
  const pw = await loadPlaywright(repoRoot);
  const routePath = route.startsWith('/') ? route : `/${route}`;
  const separator = routePath.includes('?') ? '&' : '?';
  let url = `http://127.0.0.1:${webPort}${routePath}${separator}raw=1`;
  if (theme) url += `&theme=${encodeURIComponent(theme)}`;

  let browser = null;
  let expired = false;
  const work = (async () => {
    browser = await pw.chromium.launch({
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
    if (expired) {
      await browser.close().catch(() => {});
      browser = null;
      throw new Error(`Screenshot timed out after ${SCREENSHOT_TIMEOUT_MS}ms.`);
    }
    const page = await browser.newPage({ viewport: { width: 402, height: 874 } });
    try {
      if (cookieHeader) {
        const parsed = [];
        for (const part of String(cookieHeader).split(';')) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          const eqIndex = trimmed.indexOf('=');
          const name = (eqIndex === -1 ? trimmed : trimmed.slice(0, eqIndex)).trim();
          if (!name) continue;
          const value = eqIndex === -1 ? '' : trimmed.slice(eqIndex + 1).trim();
          parsed.push({ name, value });
        }
        if (parsed.length > 0) {
          await page.context().addCookies(
            parsed.map(({ name, value }) => ({
              name,
              value,
              url: 'http://127.0.0.1:' + webPort,
            })),
          );
        }
      }
      if (theme === 'dark' || theme === 'light') {
        await page.addInitScript((t) => {
          try {
            // eslint-disable-next-line no-undef -- runs in the browser page
            window.localStorage.setItem('bm.theme', t);
          } catch {
            // Theme storage may be unavailable in the capture page.
          }
        }, theme);
      }
      await page.goto(url, { waitUntil: 'load', timeout: 15000 });
      try {
        await page.waitForTimeout(600);
      } catch {
        // Settling wait is best-effort; the screenshot still proceeds.
      }
      const buffer = await page.screenshot({ type: 'png' });
      return `data:image/png;base64,${buffer.toString('base64')}`;
    } finally {
      await page.close().catch(() => {});
    }
  })();
  work.catch(() => {});
  let timeoutId;
  try {
    return await Promise.race([
      work,
      new Promise((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          expired = true;
          reject(new Error(`Screenshot timed out after ${SCREENSHOT_TIMEOUT_MS}ms.`));
        }, SCREENSHOT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (browser) {
      const closing = browser.close().catch(() => {});
      let closeTimer;
      const bound = new Promise((resolve) => {
        closeTimer = setTimeout(resolve, 3000);
        closeTimer.unref?.();
      });
      await Promise.race([closing, bound]);
      clearTimeout(closeTimer);
    }
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error('Request body is not valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

// DNS-rebinding guard: this middleware runs before Vite's own allowedHosts
// check, and both Host and Origin are attacker-controlled under rebinding
// (the attacker's domain resolves to 127.0.0.1, so Origin host === Host and
// a same-origin comparison passes). Validate each hostname against an
// explicit loopback allowlist instead, for every method, before routing.
// Extra dev hosts can be opted in via DEV_REVIEW_ALLOWED_HOSTS (comma- or
// whitespace-separated hostnames; ports are ignored).
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1']);

function normalizeHostname(hostname) {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

/** Hostname from a Host/authority value (`host`, `host:port`, `[::1]:5180`). */
function hostnameFromAuthority(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = trimmed.includes('://') ? new URL(trimmed) : new URL(`http://${trimmed}`);
    return normalizeHostname(url.hostname);
  } catch {
    return null;
  }
}

function getAllowedHostnames() {
  const allowed = new Set(LOOPBACK_HOSTNAMES);
  for (const entry of (process.env.DEV_REVIEW_ALLOWED_HOSTS ?? '').split(/[,\s]+/)) {
    const hostname = hostnameFromAuthority(entry);
    if (hostname) allowed.add(hostname);
  }
  return allowed;
}

function firstHeaderValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

const ASSET_CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const PREVIEW_CONTENT_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

const PREVIEW_GZIP_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.svg', '.json']);

/**
 * Creates the dev-review Vite plugin. `repoRoot` is the repository root
 * (where `.dev-review/` lives); `webPort` is the Vite dev-server port used
 * for opt-in Playwright screenshots.
 */
export function devReviewPlugin({ repoRoot, webPort, autoCapture = true } = {}) {
  const root = repoRoot ?? process.cwd();
  const port = webPort ?? 5180;
  const reviewDir = getReviewDir(root);

  return {
    name: 'dev-review',
    apply: 'serve',

    configureServer(server) {
      const clients = new Set();
      let lastCookieHeader = '';
      const captureQueue = [];
      let capturingNow = null;
      const queuedKeys = new Set();
      const failedAt = new Map();
      const previewQueue = [];
      const previewQueued = new Set();
      const previewFailedAt = new Map();
      let buildingPreviewNow = null;
      let buildingPreviewKey = null;
      let activePreviewChild = null;
      const visitedRoutes = [];
      let serverClosed = false;

      const logWarn = (message) => {
        try {
          server.config.logger?.warn(`[dev-review] ${message}`);
        } catch {
          // Logging must never break the dev server.
        }
      };

      try {
        mkdirSync(path.join(reviewDir, 'rounds'), { recursive: true });
      } catch {
        // The poll below still picks the directory up once it exists.
      }

      const stateFileSignature = () => {
        const parts = [];
        for (const name of [
          'state.json',
          'rounds.json',
          'draft.json',
          'listener.json',
          'concepts.json',
          'gallery.json',
        ]) {
          try {
            const stat = statSync(path.join(reviewDir, name));
            parts.push(`${name}:${stat.mtimeMs}:${stat.size}`);
          } catch {
            parts.push(`${name}:missing`);
          }
        }
        const gitInfo = getGitInfo(root);
        parts.push(`head:${gitInfo.headSha ?? 'none'}`);
        parts.push(`branch:${gitInfo.branch ?? 'none'}`);
        return parts.join('|');
      };

      const statePayload = () => ({
        type: 'state',
        state: readState(root),
        rounds: readRounds(root).map((record) => ({
          ...record,
          hasPreviewBuild: hasPreviewBuild(root, record.round, record.commitSha),
        })),
        draft: readDraft(root),
        concepts: readConcepts(root),
        gallery: readGallery(root),
        git: getGitInfo(root),
        listener: readListener(root),
        capturing: capturingNow,
        buildingPreview: buildingPreviewNow,
      });

      const broadcast = (payload) => {
        const data = `data: ${JSON.stringify(payload)}\n\n`;
        for (const res of [...clients]) {
          try {
            res.write(data);
          } catch {
            clients.delete(res);
          }
        }
      };

      const captureKeyFor = (job) =>
        `${job.round}:${job.route}:${job.theme}:${job.commitSha ?? ''}`;

      const hasSnapshotFor = (record, route, theme) =>
        Array.isArray(record?.screenshots) &&
        record.screenshots.some(
          (shot) => shot?.route === route && shot?.theme === theme && shot?.beforePath,
        );

      const rememberCookieHeader = (req) => {
        const cookie = firstHeaderValue(req.headers?.cookie);
        if (typeof cookie === 'string' && cookie !== '') {
          lastCookieHeader = cookie;
        }
      };

      const recordVisitedRoute = (route) => {
        if (typeof route !== 'string' || route === '') return;
        const existingIndex = visitedRoutes.indexOf(route);
        if (existingIndex >= 0) visitedRoutes.splice(existingIndex, 1);
        visitedRoutes.push(route);
        while (visitedRoutes.length > 8) visitedRoutes.shift();
      };

      const enqueueCapture = (job) => {
        if (serverClosed) return false;
        if (!job || typeof job.route !== 'string' || job.route === '') return false;
        const key = captureKeyFor(job);
        if (queuedKeys.has(key)) return false;
        const failedTime = failedAt.get(key);
        if (failedTime !== undefined && Date.now() - failedTime < CAPTURE_FAILURE_COOLDOWN_MS) {
          return false;
        }
        queuedKeys.add(key);
        captureQueue.push(job);
        pumpCaptureQueue();
        return true;
      };

      const pumpCaptureQueue = () => {
        if (serverClosed || capturingNow) return;
        const job = captureQueue.shift();
        if (!job) return;
        const key = captureKeyFor(job);
        capturingNow = { route: job.route, theme: job.theme, round: job.round };
        broadcastStateIfChanged(true);
        void (async () => {
          try {
            const dataUrl = await captureScreenshot(
              root,
              port,
              job.route,
              job.theme,
              lastCookieHeader,
            );
            recordRoundSnapshot(root, {
              round: job.round,
              route: job.route,
              theme: job.theme,
              dataUrl,
              isBaseline: job.isBaseline === true,
            });
          } catch (error) {
            failedAt.set(key, Date.now());
            logWarn(
              `auto-capture failed for round ${job.round} route ${job.route}: ${error?.message ?? String(error)}`,
            );
          } finally {
            capturingNow = null;
            queuedKeys.delete(key);
            broadcastStateIfChanged(true);
            pumpCaptureQueue();
          }
        })();
      };

      /**
       * Runs one Vite preview build via async `spawn` (never blocking the
       * dev-server event loop). Resolves on exit code 0, rejects otherwise
       * (including spawn errors such as a missing cwd/binary). The active
       * child is tracked so `cleanup` can kill it on server close.
       */
      const spawnPreviewBuild = (command, args, cwd) =>
        new Promise((resolve, reject) => {
          let child;
          try {
            child = spawn(command, args, {
              cwd,
              stdio: ['ignore', 'pipe', 'pipe'],
              shell: command === 'npx' ? process.platform === 'win32' : false,
              windowsHide: true,
            });
          } catch (error) {
            reject(error);
            return;
          }
          activePreviewChild = child;
          let output = '';
          let settled = false;
          const remember = (chunk) => {
            output = `${output}${chunk.toString('utf8')}`.slice(-8192);
          };
          child.stdout?.on('data', remember);
          child.stderr?.on('data', remember);
          child.on('error', (error) => {
            if (activePreviewChild === child) activePreviewChild = null;
            if (settled) return;
            settled = true;
            reject(error);
          });
          child.on('close', (code) => {
            if (activePreviewChild === child) activePreviewChild = null;
            if (settled) return;
            settled = true;
            if (code === 0) {
              resolve();
            } else {
              const tail = output.trim().slice(-1000);
              reject(new Error(`vite build exited with code ${code}${tail ? `: ${tail}` : ''}`));
            }
          });
        });

      /**
       * Builds the interactive preview bundle for one round into
       * `getCommitPreviewDistDir(root, sha)` under the
       * `/__dev-review/preview/sha/<sha>/` base path when a valid commit
       * SHA is known (else `getPreviewDistDir(root, roundNum)` under
       * `/__dev-review/preview/v<N>/`). Builds the working tree
       * directly when the round's commit is current HEAD; otherwise a
       * temporary detached worktree of that commit is built with the main
       * tree's `node_modules` symlinked in (never `pnpm install`).
       */
      const buildPreviewForRound = async (roundNum, commitSha) => {
        const sha = isValidCommitSha(commitSha) ? commitSha : null;
        const outDir = sha ? getCommitPreviewDistDir(root, sha) : getPreviewDistDir(root, roundNum);
        const headSha = getGitInfo(root).headSha;
        const baseArg = sha
          ? `/__dev-review/preview/sha/${sha}/`
          : `/__dev-review/preview/v${roundNum}/`;
        const viteJs = path.join(root, 'apps', 'web', 'node_modules', 'vite', 'bin', 'vite.js');
        const localViteBin = path.join(root, 'apps', 'web', 'node_modules', '.bin', 'vite');
        let viteCommand;
        let buildArgs;
        if (existsSync(viteJs)) {
          // Run Node directly on Vite's JS entrypoint: identical on Linux,
          // macOS, and Windows with no `.cmd` shim or shell needed.
          viteCommand = process.execPath;
          buildArgs = [viteJs, 'build', '--base', baseArg, '--outDir', outDir, '--emptyOutDir'];
        } else if (existsSync(localViteBin)) {
          viteCommand = localViteBin;
          buildArgs = ['build', '--base', baseArg, '--outDir', outDir, '--emptyOutDir'];
        } else {
          viteCommand = 'npx';
          buildArgs = ['vite', 'build', '--base', baseArg, '--outDir', outDir, '--emptyOutDir'];
        }
        if (sha === null || sha === headSha) {
          await spawnPreviewBuild(viteCommand, buildArgs, path.join(root, 'apps', 'web'));
          return;
        }
        const worktreeDir = path.join(getReviewDir(root), `.build-wt-${roundNum}-${Date.now()}`);
        try {
          execFileSync('git', ['worktree', 'add', '--detach', worktreeDir, commitSha], {
            cwd: root,
            windowsHide: true,
          });
          const linkNodeModules = (source, target) => {
            try {
              if (!existsSync(source) || existsSync(target)) return;
              mkdirSync(path.dirname(target), { recursive: true });
              symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
            } catch {
              // Best effort: the build fails loudly if modules are missing.
            }
          };
          linkNodeModules(path.join(root, 'node_modules'), path.join(worktreeDir, 'node_modules'));
          linkNodeModules(
            path.join(root, 'apps', 'web', 'node_modules'),
            path.join(worktreeDir, 'apps', 'web', 'node_modules'),
          );
          linkNodeModules(
            path.join(root, 'packages', 'shared', 'node_modules'),
            path.join(worktreeDir, 'packages', 'shared', 'node_modules'),
          );
          await spawnPreviewBuild(viteCommand, buildArgs, path.join(worktreeDir, 'apps', 'web'));
        } finally {
          let removed = false;
          try {
            execFileSync('git', ['worktree', 'remove', '--force', worktreeDir], {
              cwd: root,
              windowsHide: true,
            });
            removed = true;
          } catch {
            // Fall through to the rmSync fallback below.
          }
          if (!removed || existsSync(worktreeDir)) {
            try {
              rmSync(worktreeDir, { recursive: true, force: true });
            } catch {
              // Temp worktree cleanup is best-effort.
            }
          }
        }
      };

      /** FIFO preview-build pump: at most one `vite build` runs at a time. */
      const pumpPreviewQueue = () => {
        if (serverClosed || buildingPreviewNow) return;
        const job = previewQueue.shift();
        if (!job) return;
        const jobKey = job.key ?? `round:${job.round}`;
        buildingPreviewNow = { round: job.round };
        buildingPreviewKey = jobKey;
        broadcastStateIfChanged(true);
        void (async () => {
          try {
            await buildPreviewForRound(job.round, job.commitSha);
            prunePreviewBuilds(root, 50);
          } catch (error) {
            previewFailedAt.set(jobKey, Date.now());
            logWarn(
              `preview build failed for round ${job.round}: ${error?.message ?? String(error)}`,
            );
          } finally {
            buildingPreviewNow = null;
            buildingPreviewKey = null;
            previewQueued.delete(jobKey);
            broadcastStateIfChanged(true);
            pumpPreviewQueue();
          }
        })();
      };

      /**
       * Queues a preview build for `roundNum`, deduplicated by commit SHA
       * (falling back to the round when no valid SHA is known) and subject
       * to a 30s cooldown after a failure (unless `force`, used by the
       * manual endpoint). A valid SHA whose commit-keyed bundle already
       * exists on disk skips the build entirely. Returns whether the job
       * was queued.
       */
      const enqueuePreviewBuild = (roundNum, commitSha, { force = false } = {}) => {
        if (serverClosed) return false;
        if (!Number.isInteger(roundNum) || roundNum < 0) return false;
        const sha = isValidCommitSha(commitSha) ? commitSha : null;
        if (sha && hasPreviewBuild(root, roundNum, sha)) {
          broadcastStateIfChanged(true);
          return false;
        }
        const key = sha ? `sha:${sha.toLowerCase()}` : `round:${roundNum}`;
        if (previewQueued.has(key)) return false;
        if (buildingPreviewKey === key) return false;
        if (!force) {
          const failedTime = previewFailedAt.get(key);
          if (failedTime !== undefined && Date.now() - failedTime < PREVIEW_FAILURE_COOLDOWN_MS) {
            return false;
          }
        }
        previewQueued.add(key);
        previewQueue.push({ round: roundNum, commitSha: commitSha ?? null, key });
        pumpPreviewQueue();
        return true;
      };

      const maybeAutoCapture = () => {
        if (!autoCapture || serverClosed) return;
        try {
          const state = readState(root);
          const rounds = readRounds(root);
          const gitInfo = getGitInfo(root);
          const viewport = readViewport(root);
          if (state.status === 'working') {
            if (!rounds.some((entry) => entry.round === 0)) {
              enqueueCapture({
                round: 0,
                route: viewport.route,
                theme: viewport.theme,
                isBaseline: true,
                commitSha: gitInfo.headSha,
              });
            }
            return;
          }
          const ensured = ensureCommitVersion(root);
          let target = ensured.record;
          if (state.status === 'ready' && state.round >= 1) {
            const candidate = ensured.rounds.find((entry) => entry.round === state.round);
            if (candidate && candidate.commitSha === gitInfo.headSha) {
              target = candidate;
            }
          }
          if (target && !hasSnapshotFor(target, viewport.route, viewport.theme)) {
            enqueueCapture({
              round: target.round,
              route: viewport.route,
              theme: viewport.theme,
              isBaseline: target.round === 0,
              commitSha: target.commitSha ?? gitInfo.headSha,
            });
          }
          if (target && !hasPreviewBuild(root, target.round, target.commitSha ?? gitInfo.headSha)) {
            enqueuePreviewBuild(target.round, target.commitSha ?? gitInfo.headSha);
          }
          if (ensured.created && target) {
            let enqueuedCount = 0;
            for (const route of [...visitedRoutes].reverse()) {
              if (enqueuedCount >= 4) break;
              if (route === viewport.route) continue;
              if (hasSnapshotFor(target, route, viewport.theme)) continue;
              const enqueued = enqueueCapture({
                round: target.round,
                route,
                theme: viewport.theme,
                isBaseline: target.round === 0,
                commitSha: target.commitSha ?? gitInfo.headSha,
              });
              if (enqueued) enqueuedCount += 1;
            }
          }
        } catch (error) {
          logWarn(`auto-capture check failed: ${error?.message ?? String(error)}`);
        }
      };

      let lastSignature = stateFileSignature();
      const broadcastStateIfChanged = (force = false) => {
        if (serverClosed) return;
        // statSync inside stateFileSignature already tolerates missing
        // files; this guard also survives Windows EBUSY/EPERM from a
        // concurrently heartbeating `pnpm review wait` (listener.json
        // changes every 2s) so the 1s poll never crashes the dev server.
        let signature;
        try {
          signature = stateFileSignature();
        } catch {
          return;
        }
        if (!force && signature === lastSignature) return;
        lastSignature = signature;
        try {
          broadcast(statePayload());
        } catch (error) {
          logWarn(`failed to broadcast review state: ${error?.message ?? String(error)}`);
        }
        maybeAutoCapture();
      };

      let stateTimer = null;
      const scheduleStateBroadcast = () => {
        if (stateTimer) clearTimeout(stateTimer);
        stateTimer = setTimeout(() => {
          stateTimer = null;
          broadcastStateIfChanged();
        }, STATE_WATCH_DEBOUNCE_MS);
      };

      let dirWatcher = null;
      try {
        dirWatcher = watch(reviewDir, () => scheduleStateBroadcast());
      } catch {
        dirWatcher = null;
      }

      const pollTimer = setInterval(() => broadcastStateIfChanged(), STATE_POLL_MS);
      pollTimer.unref?.();

      const heartbeatTimer = setInterval(() => {
        for (const res of [...clients]) {
          try {
            res.write(': ping\n\n');
          } catch {
            clients.delete(res);
          }
        }
      }, SSE_HEARTBEAT_MS);
      heartbeatTimer.unref?.();

      let fileTimer = null;
      let pendingFile = null;
      const onFileChange = (file) => {
        const resolvedRoot = path.resolve(root);
        const resolvedFile = path.resolve(file);
        let rel = path.relative(resolvedRoot, resolvedFile).replace(/\\/g, '/');
        if (process.platform === 'win32' && (rel === '..' || rel.startsWith('../'))) {
          // Drive-letter casing can make path.relative escape the root on
          // Windows; fall back to a case-insensitive prefix strip.
          const rootNorm = resolvedRoot.replace(/\\/g, '/').toLowerCase();
          const fileNorm = resolvedFile.replace(/\\/g, '/').toLowerCase();
          if (fileNorm.startsWith(`${rootNorm}/`)) {
            rel = fileNorm.slice(rootNorm.length + 1);
          }
        }
        if (!rel.startsWith('apps/web/src/')) return;
        if (rel.startsWith('apps/web/src/dev-phone/') || rel.includes('/dev-phone/')) return;
        pendingFile = rel;
        if (fileTimer) clearTimeout(fileTimer);
        fileTimer = setTimeout(() => {
          fileTimer = null;
          if (pendingFile) {
            broadcast({ type: 'file-activity', file: pendingFile, at: new Date().toISOString() });
            pendingFile = null;
          }
        }, FILE_ACTIVITY_DEBOUNCE_MS);
      };
      server.watcher.on('change', onFileChange);

      const cleanup = () => {
        serverClosed = true;
        captureQueue.length = 0;
        queuedKeys.clear();
        previewQueue.length = 0;
        previewQueued.clear();
        buildingPreviewNow = null;
        buildingPreviewKey = null;
        if (activePreviewChild) {
          try {
            activePreviewChild.kill();
          } catch {
            // Child already gone.
          }
          activePreviewChild = null;
        }
        if (stateTimer) clearTimeout(stateTimer);
        if (fileTimer) clearTimeout(fileTimer);
        stateTimer = null;
        fileTimer = null;
        clearInterval(pollTimer);
        clearInterval(heartbeatTimer);
        try {
          dirWatcher?.close();
        } catch {
          // Already closed.
        }
        dirWatcher = null;
        try {
          server.watcher.off?.('change', onFileChange);
        } catch {
          // Watcher may already be torn down.
        }
        for (const res of [...clients]) {
          try {
            res.end();
          } catch {
            // Client already gone.
          }
        }
        clients.clear();
      };
      server.httpServer?.on('close', cleanup);

      const handleFeedback = async (res, body) => {
        if (body?.capturePlaywright === true && Array.isArray(body.screenshots)) {
          for (const shot of body.screenshots) {
            if (shot && typeof shot === 'object' && !shot.beforeDataUrl && shot.route) {
              try {
                const dataUrl = await captureScreenshot(
                  root,
                  port,
                  shot.route,
                  shot.theme,
                  lastCookieHeader,
                );
                if (dataUrl) shot.beforeDataUrl = dataUrl;
              } catch {
                // Screenshot capture is best-effort; submission proceeds.
              }
            }
          }
        }
        const result = submitFeedback(root, body ?? {});
        if (autoCapture && !hasPreviewBuild(root, result.round, getGitInfo(root).headSha)) {
          enqueuePreviewBuild(result.round, getGitInfo(root).headSha);
        }
        broadcastStateIfChanged(true);
        sendJson(res, 200, { ok: true, ...result });
      };

      server.middlewares.use('/__dev-review', async (req, res) => {
        try {
          // Reject non-loopback Host (and Origin, when present) for every
          // method before routing — see LOOPBACK_HOSTNAMES above.
          const allowedHostnames = getAllowedHostnames();
          const hostHostname = hostnameFromAuthority(firstHeaderValue(req.headers.host));
          if (!hostHostname || !allowedHostnames.has(hostHostname)) {
            sendJson(res, 403, { ok: false, error: 'Forbidden host.' });
            return;
          }
          const originHeader = firstHeaderValue(req.headers.origin);
          if (originHeader) {
            let originHostname = null;
            try {
              originHostname = normalizeHostname(new URL(originHeader).hostname);
            } catch {
              originHostname = null;
            }
            if (!originHostname || !allowedHostnames.has(originHostname)) {
              sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected.' });
              return;
            }
          }

          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          let subPath = url.pathname;
          if (subPath.startsWith('/__dev-review')) {
            subPath = subPath.slice('/__dev-review'.length) || '/';
          }
          const method = req.method ?? 'GET';

          if (method !== 'GET') {
            const contentType = String(req.headers['content-type'] ?? '')
              .trim()
              .toLowerCase();
            if (!contentType.startsWith('application/json')) {
              sendJson(res, 415, {
                ok: false,
                error: 'Content-Type must be application/json.',
              });
              return;
            }
          }

          if (method === 'GET' && subPath === '/events') {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache, no-store',
              Connection: 'keep-alive',
            });
            try {
              res.write(`data: ${JSON.stringify(statePayload())}\n\n`);
            } catch {
              // Client disconnected immediately.
            }
            clients.add(res);
            req.on('close', () => clients.delete(res));
            res.on('close', () => clients.delete(res));
            return;
          }

          if (method === 'GET' && subPath === '/state') {
            rememberCookieHeader(req);
            sendJson(res, 200, {
              state: readState(root),
              rounds: readRounds(root).map((record) => ({
                ...record,
                hasPreviewBuild: hasPreviewBuild(root, record.round, record.commitSha),
              })),
              draft: readDraft(root),
              concepts: readConcepts(root),
              gallery: readGallery(root),
              git: getGitInfo(root),
              listener: readListener(root),
              capturing: capturingNow,
              buildingPreview: buildingPreviewNow,
            });
            return;
          }

          if (method === 'GET' && subPath === '/gallery') {
            sendJson(res, 200, { ok: true, items: readGallery(root) });
            return;
          }

          if (method === 'POST' && subPath === '/gallery/remove') {
            const body = await readJsonBody(req);
            if (typeof body?.id !== 'string' || body.id.trim() === '') {
              sendJson(res, 400, { ok: false, error: 'Field "id" is required.' });
              return;
            }
            const { removed, items } = removeGalleryItem(root, body.id);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, removed, items });
            return;
          }

          if (method === 'POST' && subPath === '/gallery/clear') {
            const { items } = clearGallery(root);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, items });
            return;
          }

          if (method === 'POST' && subPath === '/draft') {
            const body = await readJsonBody(req);
            const draftInput =
              body && typeof body === 'object' && body.draft && typeof body.draft === 'object'
                ? body.draft
                : body;
            const draft = saveDraft(root, draftInput ?? {});
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, draft });
            return;
          }

          if (method === 'POST' && subPath === '/unlock') {
            const { state } = unlockReview(root);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, state });
            return;
          }

          if (method === 'POST' && subPath === '/concepts/request') {
            const body = await readJsonBody(req);
            try {
              const { concepts } = requestDesignConcepts(root, {
                prompt: body?.prompt,
                route: body?.route,
                theme: body?.theme,
                target: body?.target,
                engine: body?.engine,
              });
              broadcastStateIfChanged(true);
              sendJson(res, 200, { ok: true, concepts });
            } catch (error) {
              sendJson(res, 400, { ok: false, error: error?.message ?? String(error) });
            }
            return;
          }

          if (
            method === 'POST' &&
            (subPath === '/concepts/feedback' || subPath === '/concepts/regenerate')
          ) {
            const body = await readJsonBody(req);
            try {
              const { concepts } = submitConceptFeedback(root, {
                feedback: body?.feedback,
                preferredOption: body?.preferredOption,
                engine: body?.engine,
              });
              broadcastStateIfChanged(true);
              sendJson(res, 200, { ok: true, concepts });
            } catch (error) {
              sendJson(res, 400, { ok: false, error: error?.message ?? String(error) });
            }
            return;
          }

          if (method === 'POST' && subPath === '/concepts/select') {
            const body = await readJsonBody(req);
            try {
              const { concepts } = selectDesignConcept(root, {
                option: body?.option,
                note: body?.note,
              });
              broadcastStateIfChanged(true);
              sendJson(res, 200, { ok: true, concepts });
            } catch (error) {
              sendJson(res, 400, { ok: false, error: error?.message ?? String(error) });
            }
            return;
          }

          if (method === 'POST' && subPath === '/concepts/cancel') {
            const { concepts } = cancelDesignConcepts(root);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, concepts });
            return;
          }

          if (method === 'POST' && subPath === '/concepts/reset') {
            const { concepts } = resetDesignConcepts(root);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, concepts });
            return;
          }

          if (method === 'POST' && subPath === '/feedback') {
            const body = await readJsonBody(req);
            await handleFeedback(res, body);
            return;
          }

          if (method === 'POST' && subPath === '/approve') {
            const body = await readJsonBody(req);
            const result = approveRound(root, {
              round: body?.round,
              note: typeof body?.note === 'string' ? body.note : '',
            });
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, ...result });
            return;
          }

          if (method === 'POST' && subPath === '/revert') {
            const body = await readJsonBody(req);
            if (body?.round === undefined || body?.round === null) {
              sendJson(res, 400, { ok: false, error: 'Field "round" is required.' });
              return;
            }
            const result = revertToRound(root, body.round);
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, ...result });
            return;
          }

          if (method === 'POST' && subPath === '/viewport') {
            rememberCookieHeader(req);
            const body = await readJsonBody(req);
            const input =
              body && typeof body === 'object' && body.viewport && typeof body.viewport === 'object'
                ? body.viewport
                : body;
            const viewport = saveViewport(root, input ?? {});
            recordVisitedRoute(viewport.route);
            if (autoCapture) {
              try {
                if (readState(root).status !== 'working') {
                  const ensured = ensureCommitVersion(root);
                  if (ensured.created) broadcastStateIfChanged(true);
                  if (
                    ensured.record &&
                    !hasSnapshotFor(ensured.record, viewport.route, viewport.theme)
                  ) {
                    enqueueCapture({
                      round: ensured.round,
                      route: viewport.route,
                      theme: viewport.theme,
                      isBaseline: ensured.round === 0,
                      commitSha: ensured.record.commitSha,
                    });
                  }
                  if (
                    ensured.record &&
                    !hasPreviewBuild(root, ensured.round, ensured.record.commitSha)
                  ) {
                    enqueuePreviewBuild(ensured.round, ensured.record.commitSha);
                  }
                }
              } catch (error) {
                logWarn(`auto-capture viewport check failed: ${error?.message ?? String(error)}`);
              }
            }
            sendJson(res, 200, { ok: true, viewport });
            return;
          }

          if (method === 'POST' && subPath === '/preview-build') {
            const body = await readJsonBody(req);
            const roundNum = body?.round;
            const record = readRounds(root).find((entry) => entry.round === roundNum);
            if (!record) {
              sendJson(res, 404, { ok: false, error: `Round ${String(roundNum)} not found.` });
              return;
            }
            if (hasPreviewBuild(root, roundNum, record.commitSha)) {
              sendJson(res, 200, { ok: true, ready: true, round: roundNum });
              return;
            }
            enqueuePreviewBuild(roundNum, record.commitSha, { force: true });
            sendJson(res, 200, { ok: true, building: true, round: roundNum });
            return;
          }

          if (method === 'POST' && subPath === '/snapshot') {
            rememberCookieHeader(req);
            const body = await readJsonBody(req);
            const viewport = readViewport(root);
            const route =
              typeof body?.route === 'string' && body.route !== '' ? body.route : viewport.route;
            const theme =
              body?.theme === 'dark' || body?.theme === 'light' ? body.theme : viewport.theme;
            const isBaseline = body?.isBaseline === true;
            const summary =
              typeof body?.summary === 'string' && body.summary !== '' ? body.summary : undefined;
            let dataUrl;
            try {
              dataUrl = await captureScreenshot(
                root,
                port,
                route,
                theme,
                firstHeaderValue(req.headers.cookie) || lastCookieHeader,
              );
            } catch (error) {
              sendJson(res, 200, {
                ok: false,
                fallback: true,
                reason: error?.message ?? String(error),
              });
              return;
            }
            let resolvedRound = body?.round;
            if (resolvedRound === undefined && isBaseline !== true) {
              try {
                resolvedRound = ensureCommitVersion(root).round;
              } catch {
                resolvedRound = body?.round;
              }
            }
            const result = recordRoundSnapshot(root, {
              round: resolvedRound,
              route,
              theme,
              dataUrl,
              isBaseline,
              summary,
            });
            broadcastStateIfChanged(true);
            sendJson(res, 200, { ok: true, round: result.round, screenshot: result.screenshot });
            return;
          }

          if (method === 'GET' && subPath === '/diff') {
            const roundParam = url.searchParams.get('round');
            const roundNum = roundParam === null ? NaN : Number(roundParam);
            if (!Number.isFinite(roundNum)) {
              sendJson(res, 400, { ok: false, error: 'Query parameter "round" is required.' });
              return;
            }
            try {
              sendJson(res, 200, getRoundDiff(root, roundNum));
            } catch (error) {
              sendJson(res, 404, { ok: false, error: error?.message ?? String(error) });
            }
            return;
          }

          if (method === 'GET' && subPath === '/asset') {
            const assetPath = url.searchParams.get('path');
            if (!assetPath) {
              sendJson(res, 400, { ok: false, error: 'Query parameter "path" is required.' });
              return;
            }
            let resolved;
            try {
              resolved = resolveSafeAssetPath(root, assetPath);
            } catch (error) {
              sendJson(res, 400, { ok: false, error: error?.message ?? String(error) });
              return;
            }
            if (!existsSync(resolved)) {
              sendJson(res, 404, { ok: false, error: 'Asset not found.' });
              return;
            }
            const extension = path.extname(resolved).toLowerCase();
            const contentType = ASSET_CONTENT_TYPES[extension] ?? 'application/octet-stream';
            res.writeHead(200, {
              'Content-Type': contentType,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            res.end(readFileSync(resolved));
            return;
          }

          if (method === 'POST' && subPath === '/screenshot') {
            const body = await readJsonBody(req);
            const route = typeof body?.route === 'string' ? body.route : '';
            if (!route) {
              sendJson(res, 200, { ok: false, fallback: true, reason: 'Missing route.' });
              return;
            }
            try {
              const dataUrl = await captureScreenshot(
                root,
                port,
                route,
                body?.theme,
                lastCookieHeader,
              );
              sendJson(res, 200, { ok: true, dataUrl });
            } catch (error) {
              sendJson(res, 200, {
                ok: false,
                fallback: true,
                reason: error?.message ?? String(error),
              });
            }
            return;
          }

          if (method === 'GET') {
            const shaMatch = /^\/preview\/sha\/([^/]+)(\/.*)?$/.exec(subPath);
            const previewMatch = /^\/preview\/v(\d+)(\/.*)?$/.exec(subPath);
            if (shaMatch || previewMatch) {
              let distDir;
              let bootstrapArg;
              let remainder;
              if (shaMatch) {
                const sha = shaMatch[1];
                if (!isValidCommitSha(sha)) {
                  sendJson(res, 404, { ok: false, error: 'Preview build not available.' });
                  return;
                }
                distDir = getCommitPreviewDistDir(root, sha);
                bootstrapArg = `/__dev-review/preview/sha/${sha}`;
                remainder = shaMatch[2] ?? '/';
              } else {
                const roundNum = Number(previewMatch[1]);
                distDir = getPreviewDistDir(root, roundNum);
                bootstrapArg = roundNum;
                remainder = previewMatch[2] ?? '/';
              }
              if (!existsSync(path.join(distDir, 'index.html'))) {
                if (shaMatch) {
                  const sha = shaMatch[1];
                  const match = readRounds(root).find(
                    (entry) =>
                      entry.commitSha === sha &&
                      existsSync(path.join(getPreviewDistDir(root, entry.round), 'index.html')),
                  );
                  if (match) {
                    res.writeHead(302, {
                      Location: `/__dev-review/preview/v${match.round}${shaMatch[2] ?? ''}${url.search}`,
                    });
                    res.end();
                    return;
                  }
                }
                if (!shaMatch) {
                  const roundNum = Number(previewMatch[1]);
                  const record = readRounds(root).find((entry) => entry.round === roundNum);
                  const sha = record?.commitSha;
                  if (
                    isValidCommitSha(sha) &&
                    existsSync(path.join(getCommitPreviewDistDir(root, sha), 'index.html'))
                  ) {
                    res.writeHead(302, {
                      Location: `/__dev-review/preview/sha/${sha}${previewMatch[2] ?? ''}${url.search}`,
                    });
                    res.end();
                    return;
                  }
                }
                sendJson(res, 404, { ok: false, error: 'Preview build not available.' });
                return;
              }
              let relPath = remainder.replace(/^\//, '');
              try {
                relPath = decodeURIComponent(relPath);
              } catch {
                // Keep the raw path; the segment checks below still apply.
              }
              const segments = relPath
                .split('/')
                .filter((segment) => segment !== '' && segment !== '.');
              const resolvedDist = path.resolve(distDir);
              const candidate =
                segments.length > 0 ? path.resolve(resolvedDist, ...segments) : resolvedDist;
              const traversal = segments.includes('..') || !isPathInside(candidate, resolvedDist);
              if (traversal) {
                sendJson(res, 404, { ok: false, error: 'Preview asset not found.' });
                return;
              }
              const relJoined = segments.join('/');
              if (relJoined !== '' && relJoined !== 'index.html' && existsSync(candidate)) {
                let realCandidate = null;
                let realDist = null;
                try {
                  realDist = realpathSync(resolvedDist);
                  realCandidate = realpathSync(candidate);
                } catch {
                  realCandidate = null;
                }
                if (realCandidate === null || !isPathInside(realCandidate, realDist)) {
                  sendJson(res, 404, { ok: false, error: 'Preview asset not found.' });
                  return;
                }
                if (statSync(candidate).isFile()) {
                  const extension = path.extname(candidate).toLowerCase();
                  const contentType =
                    PREVIEW_CONTENT_TYPES[extension] ?? 'application/octet-stream';
                  const cacheControl =
                    segments[0] === 'assets'
                      ? 'public, max-age=31536000, immutable'
                      : 'public, max-age=3600';
                  const body = readFileSync(candidate);
                  const acceptEncoding = String(
                    firstHeaderValue(req.headers['accept-encoding']) ?? '',
                  );
                  if (PREVIEW_GZIP_EXTENSIONS.has(extension) && acceptEncoding.includes('gzip')) {
                    const compressed = gzipSync(body);
                    res.writeHead(200, {
                      'Content-Type': contentType,
                      'Cache-Control': cacheControl,
                      'Content-Encoding': 'gzip',
                      'Content-Length': compressed.length,
                    });
                    res.end(compressed);
                  } else {
                    res.writeHead(200, {
                      'Content-Type': contentType,
                      'Cache-Control': cacheControl,
                      'Content-Length': body.length,
                    });
                    res.end(body);
                  }
                  return;
                }
              }
              const html = readFileSync(path.join(resolvedDist, 'index.html'), 'utf8');
              const bootstrapped = injectPreviewBootstrap(html, bootstrapArg);
              res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'Content-Length': Buffer.byteLength(bootstrapped),
              });
              res.end(bootstrapped);
              return;
            }
          }

          sendJson(res, 404, { ok: false, error: 'Not found.' });
        } catch (error) {
          if (res.headersSent) {
            res.end();
            return;
          }
          const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 400;
          sendJson(res, statusCode, {
            ok: false,
            error: error?.message ?? String(error),
          });
        }
      });
    },
  };
}
