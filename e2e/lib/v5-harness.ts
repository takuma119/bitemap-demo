import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

const require = createRequire(import.meta.url);

/** Repo root, resolved from this file so the cwd does not matter. */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const prototypeDir = resolve(repoRoot, 'design/v5-prototype');

const FONT_CSS_FILES: Array<[pkg: string, file: string]> = [
  ['huninn', '400.css'],
  ['noto-sans-tc', '400.css'],
  ['noto-sans-tc', '500.css'],
  ['noto-sans-tc', '700.css'],
];

/**
 * Locate an @fontsource package directory.
 *
 * pnpm links workspace packages into node_modules. In a shared-worktree install
 * those links can dangle after a sibling worktree is removed, even though the
 * package is still in the workspace store. Fall back to the store so captures
 * keep using exactly the same local font files.
 */
function resolveFontPackage(pkg: string): string {
  try {
    return dirname(require.resolve(`@fontsource/${pkg}/400.css`));
  } catch {
    const store = resolve(repoRoot, 'node_modules/.pnpm');
    const prefix = `@fontsource+${pkg}@`;
    let entries: string[];
    try {
      entries = readdirSync(store)
        .filter((name) => name.startsWith(prefix))
        .sort();
    } catch {
      entries = [];
    }
    for (const entry of entries.reverse()) {
      const dir = resolve(store, entry, 'node_modules/@fontsource', pkg);
      try {
        readFileSync(resolve(dir, '400.css'));
        return dir;
      } catch {
        // try the next store entry
      }
    }
    throw new Error(`cannot locate @fontsource/${pkg}; run pnpm install`);
  }
}

const FONT_PACKAGES = new Map<string, string>(
  [...new Set(FONT_CSS_FILES.map(([pkg]) => pkg))].map((pkg) => [pkg, resolveFontPackage(pkg)]),
);

function fontDir(pkg: string): string {
  const dir = FONT_PACKAGES.get(pkg);
  if (dir === undefined) throw new Error(`unknown font package "${pkg}"`);
  return dir;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

export interface HarnessServer {
  origin: string;
  close(): Promise<void>;
}

/**
 * Screenshots are serialized across all harness pages. SwiftShader-backed
 * Chromium can stall when two captureScreenshot requests run at once, which
 * shows up as a 30s `waiting for fonts to load` timeout on the second page.
 */
let screenshotQueue: Promise<unknown> = Promise.resolve();

export function takeScreenshot(
  page: Page,
  options?: Parameters<Page['screenshot']>[0],
): Promise<Buffer> {
  const next = screenshotQueue.then(async () => {
    // Only one page is focused at a time; bring it forward and let Chromium
    // start presenting frames before asking for the capture.
    await page.bringToFront();
    await delay(50);
    return page.screenshot(options);
  });
  screenshotQueue = next.catch(() => undefined);
  return next;
}

function contentType(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

function isWithin(root: string, file: string): boolean {
  return file === root || file.startsWith(root + sep);
}

/**
 * Creature SVGs carry their own `<style>` with infinite CSS animations. An SVG
 * loaded through `<img>` runs those on its own timeline in real time: the fake
 * clock, `document.getAnimations()` and `animation.pause()` cannot reach them,
 * so every capture races the animation. Inject a rule right after the opening
 * `<svg …>` tag that pauses every animation from creation. A paused animation
 * stays at currentTime 0, honouring each rule's own `animation-delay`, which
 * matches how the harness pauses document animations (currentTime = 0) and how
 * the app's parity tests freeze inline creatures. The files on disk are
 * unchanged; the manual `python3 -m http.server` view still animates.
 */
const FREEZE_SVG_STYLE =
  '<style>*,*::before,*::after{animation-play-state:paused!important}</style>';

export function freezeSvgAnimations(svg: string): string {
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) return svg;
  const at = open.index + open[0].length;
  return svg.slice(0, at) + FREEZE_SVG_STYLE + svg.slice(at);
}

async function serveFile(
  res: ServerResponse,
  file: string,
  freezeAnimations = false,
): Promise<void> {
  let body: Buffer | string = await readFile(file);
  if (freezeAnimations) body = freezeSvgAnimations(body.toString('utf8'));
  res.writeHead(200, {
    'content-type': contentType(file),
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  if (pathname.startsWith('/__fonts/')) {
    const rest = pathname.slice('/__fonts/'.length);
    const slash = rest.indexOf('/');
    const pkg = slash === -1 ? rest : rest.slice(0, slash);
    const rel = slash === -1 ? '' : rest.slice(slash + 1);
    const root = FONT_PACKAGES.get(pkg);
    if (!root || rel === '') {
      res.writeHead(404).end();
      return;
    }
    const file = resolve(root, rel);
    if (!isWithin(root, file)) {
      res.writeHead(403).end();
      return;
    }
    try {
      await serveFile(res, file);
    } catch {
      res.writeHead(404).end();
    }
    return;
  }

  const file = resolve(prototypeDir, '.' + pathname);
  if (!isWithin(prototypeDir, file)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const freeze = pathname.startsWith('/assets/') && extname(file).toLowerCase() === '.svg';
    await serveFile(res, file, freeze);
  } catch {
    res.writeHead(404).end();
  }
}

/**
 * Serve design/v5-prototype/ read-only from a loopback port, plus the two
 * @fontsource packages under /__fonts/<pkg>/<path>. Paths are resolved from
 * import.meta.url, so callers may run from any cwd.
 */
export async function startHarnessServer(): Promise<HarnessServer> {
  const server = createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolvePromise();
    });
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('harness server did not bind to a TCP port');
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolvePromise, reject) => {
        server.close((error) => (error ? reject(error) : resolvePromise()));
      }),
  };
}

/** Rewrite fontsource's relative file URLs onto our local /__fonts route. */
function fontFaceCss(origin: string): string {
  return FONT_CSS_FILES.map(([pkg, file]) => {
    const source = readFileSync(resolve(fontDir(pkg), file), 'utf8');
    return source.replaceAll('url(./files/', `url(${origin}/__fonts/${pkg}/files/`);
  }).join('\n');
}

const FROZEN_TIME = new Date('2026-12-07T12:08:00+08:00');

/**
 * Per-screen fake-time budget. The default covers most screens; anything with
 * a longer JS sequence needs an explicit settle:
 * - roulette: 3s countdown + 3.6s spin + 700ms winner reveal = 7.3s
 * - choose: card-teaching animation is removed after 6.6s
 * - map-dice: 12 hops finish at ~2.56s, then the card rises (260ms)
 */
const SETTLE_OVERRIDES: Record<string, number> = {
  roulette: 7600,
  choose: 7000,
  'map-dice': 3200,
};

const DEFAULT_SETTLE = 4000;

export interface HarnessOptions {
  settle?: number;
  seed?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/**
 * Open one prototype screen in the harness, deterministically:
 * network is local-only, the clock is frozen, animations are settled, and any
 * page/console error during load is raised.
 */
export async function openHarnessScreen(
  page: Page,
  origin: string,
  id: string,
  theme: 'light' | 'dark',
  opts: HarnessOptions = {},
): Promise<void> {
  const errors: string[] = [];
  const onPageError = (error: Error): void => {
    errors.push(`pageerror: ${error.message}`);
  };
  const onConsole = (message: { type: () => string; text: () => string }): void => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  };

  const css = fontFaceCss(origin);
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('https://fonts.googleapis.com/')) {
      await route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: css });
      return;
    }
    let isLocal: boolean;
    try {
      isLocal = new URL(url).origin === origin;
    } catch {
      isLocal = false;
    }
    if (isLocal) {
      await route.continue();
    } else {
      await route.abort();
    }
  });

  // install() only affects the page from here on, so it must run before goto.
  // install() lets real time tick during loading; pauseAt() actually freezes
  // the clock, so every screen's timers start at the same virtual instant.
  // Start a minute early so pausing at FROZEN_TIME is always a forward jump.
  await page.clock.install({ time: new Date(FROZEN_TIME.getTime() - 60_000) });
  await page.clock.pauseAt(FROZEN_TIME);

  page.on('pageerror', onPageError);
  page.on('console', onConsole);

  try {
    const seed = opts.seed ?? 1;
    await page.goto(
      `${origin}/harness.html?screen=${encodeURIComponent(id)}&theme=${theme}&seed=${seed}`,
      {
        waitUntil: 'load',
      },
    );

    // Do not poll with waitForFunction: it uses in-page rAF/timers, which the
    // fake clock has frozen. Poll from Node instead.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const state = await page.evaluate(() => ({
        ready: document.documentElement.dataset.ready === '1',
        error: document.documentElement.dataset.error ?? null,
      }));
      if (state.error !== null) throw new Error(`harness: unknown screen "${id}"`);
      if (state.ready) break;
      if (Date.now() > deadline) throw new Error(`harness: "${id}" did not become ready in 30s`);
      await delay(50);
    }

    const settle = opts.settle ?? SETTLE_OVERRIDES[id] ?? DEFAULT_SETTLE;
    await page.clock.runFor(settle);

    // Flush pending rAF callbacks first: a class added by the last frame can
    // start a transition, and that transition must be settled too.
    await page.clock.runFor(16);
    await page.clock.runFor(16);

    // CSS animations ignore the fake clock: finish finite ones at their end
    // state and hold infinite ones at t=0 so each capture is stable.
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        const timing = animation.effect?.getTiming();
        const iterations = timing?.iterations ?? 1;
        if (Number.isFinite(iterations)) {
          try {
            animation.finish();
          } catch {
            /* an animation without a resolved current time cannot finish */
          }
        } else {
          animation.pause();
          animation.currentTime = 0;
        }
      }
    });

    await page.addStyleTag({
      content: '*, *::before, *::after { caret-color: transparent !important; }',
    });

    // Two more frames let the settled animation state reach the compositor.
    await page.clock.runFor(16);
    await page.clock.runFor(16);

    // The fake clock does not produce real compositor frames. Give Chromium a
    // short real-time window and force one presentation, so the caller's
    // screenshot does not race the first paint of the settled state.
    await delay(100);
    await takeScreenshot(page);
    await delay(50);
    await takeScreenshot(page);
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
  }

  if (errors.length > 0) {
    throw new Error(`harness errors on "${id}" (${theme}):\n${errors.join('\n')}`);
  }
}

declare global {
  interface Window {
    __harness: { ids: string[] };
  }
}
