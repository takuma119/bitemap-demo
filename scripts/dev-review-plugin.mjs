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
import { existsSync, mkdirSync, readFileSync, statSync, watch } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  approveRound,
  ensureCommitVersion,
  getGitInfo,
  getReviewDir,
  getRoundDiff,
  readDraft,
  readListener,
  readRounds,
  readState,
  readViewport,
  recordRoundSnapshot,
  resolveSafeAssetPath,
  revertToRound,
  saveDraft,
  saveViewport,
  submitFeedback,
  unlockReview,
} from './dev-review-core.mjs';

const MAX_BODY_BYTES = 64 * 1024 * 1024;
const SCREENSHOT_TIMEOUT_MS = 20000;
const CAPTURE_FAILURE_COOLDOWN_MS = 30000;
const STATE_WATCH_DEBOUNCE_MS = 120;
const STATE_POLL_MS = 1000;
const FILE_ACTIVITY_DEBOUNCE_MS = 300;
const SSE_HEARTBEAT_MS = 15000;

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
  try {
    return await Promise.race([
      work,
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          expired = true;
          reject(new Error(`Screenshot timed out after ${SCREENSHOT_TIMEOUT_MS}ms.`));
        }, SCREENSHOT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (browser) await browser.close().catch(() => {});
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
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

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
        for (const name of ['state.json', 'rounds.json', 'draft.json', 'listener.json']) {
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
        rounds: readRounds(root),
        draft: readDraft(root),
        git: getGitInfo(root),
        listener: readListener(root),
        capturing: capturingNow,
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
        const signature = stateFileSignature();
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
        const rel = path.relative(root, file).split(path.sep).join('/');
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
              rounds: readRounds(root),
              draft: readDraft(root),
              git: getGitInfo(root),
              listener: readListener(root),
              capturing: capturingNow,
            });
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
                }
              } catch (error) {
                logWarn(`auto-capture viewport check failed: ${error?.message ?? String(error)}`);
              }
            }
            sendJson(res, 200, { ok: true, viewport });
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
