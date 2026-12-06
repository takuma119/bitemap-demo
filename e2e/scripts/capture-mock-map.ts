/**
 * One-off capture of the 140 mock places on the real OpenFreeMap basemap.
 *
 * Starts a throwaway server (PORT=5189, temp DB seeded with the mock world) and
 * the Vite dev server (WEB_PORT=5188), then screenshots the `?allPlaces=1` map
 * around 中原大學 at a zoom that frames every pin. Tiles are NOT mocked: this
 * is the only script (besides the street-line one) that may reach OpenFreeMap.
 *
 *   pnpm --filter @bitemap/e2e exec tsx scripts/capture-mock-map.ts
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { chromiumFlags } from '../chromium-flags';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const API_PORT = 5189;
const WEB_PORT = 5188;
const NOON = new Date('2026-12-07T12:08:00+08:00');
const OUT_PATH = join(repoRoot, 'design/map-checks/mock-140-places.png');
const DB_PATH = join(tmpdir(), `bitemap-mock-map-${process.pid}.db`);

/** The subset of MapLibre the app exposes on `window` for captures. */
interface MapHandle {
  jumpTo(options: { center: [number, number]; zoom: number; pitch: number; bearing: number }): void;
  fitBounds(
    bounds: [[number, number], [number, number]],
    options: { padding: number; duration: number; maxZoom: number },
  ): void;
  once(event: 'idle', listener: () => void): void;
}

interface MapWindow {
  __bmMap?: MapHandle;
}

function envWith(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return { ...Object.fromEntries(inherited), ...extra };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function run(command: string, args: string[], env: Record<string, string>): Promise<void> {
  const child = spawn(command, args, { cwd: repoRoot, env, stdio: 'inherit' });
  const [code] = (await once(child, 'exit')) as [number | null];
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${String(code)}`);
}

function start(command: string, args: string[], env: Record<string, string>): ChildProcess {
  // Detached so the child leads its own process group; pnpm spreads its
  // children across groups, so we signal the whole group on shutdown.
  return spawn(command, args, {
    cwd: repoRoot,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (child === null || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
  await Promise.race([once(child, 'exit'), delay(5_000)]);
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

async function waitFor(url: string, label: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await delay(250);
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

async function main(): Promise<void> {
  const serverEnv = envWith({
    HOST: '127.0.0.1',
    PORT: String(API_PORT),
    NODE_ENV: 'test',
    DEV_AUTH: '1',
    LOG_LEVEL: 'warn',
    DB_PATH,
  });
  const webEnv = envWith({ WEB_PORT: String(WEB_PORT), PORT: String(API_PORT) });

  let server: ChildProcess | null = null;
  let web: ChildProcess | null = null;

  try {
    await run('pnpm', ['--filter', '@bitemap/server', 'db:reset'], serverEnv);
    await run('pnpm', ['--filter', '@bitemap/server', 'seed:mock'], serverEnv);

    server = start(
      'pnpm',
      ['--filter', '@bitemap/server', 'exec', 'tsx', 'src/index.ts'],
      serverEnv,
    );
    web = start('pnpm', ['--filter', '@bitemap/web', 'exec', 'vite'], webEnv);

    await waitFor(`http://127.0.0.1:${API_PORT}/healthz`, 'API server');
    await waitFor(`http://127.0.0.1:${WEB_PORT}/`, 'Vite dev server');

    const browser = await chromium.launch({ args: [...chromiumFlags] });
    try {
      const context = await browser.newContext({
        viewport: { width: 800, height: 900 },
        deviceScaleFactor: 2,
        locale: 'zh-TW',
        timezoneId: 'Asia/Taipei',
        userAgent: 'BiteMap-dev',
      });
      const page = await context.newPage();
      // Fixed noon keeps the map out of the 23:00–07:00 night presentation.
      await page.clock.setFixedTime(NOON);

      await page.goto(`http://127.0.0.1:${WEB_PORT}/?allPlaces=1&theme=light`);
      await page.locator('[data-map-ready="1"]').waitFor({ state: 'visible', timeout: 30_000 });

      // Let the initial camera ease settle before overriding it.
      await delay(1_500);
      await page.evaluate(() => {
        const map = (window as unknown as MapWindow).__bmMap;
        map?.jumpTo({ center: [121.2405, 24.9565], zoom: 15.6, pitch: 0, bearing: 0 });
      });

      // Fit the camera to every place the screen is showing, so all pins land
      // inside the viewport (the overlay declutters against the visible box).
      const placeCount = await page.evaluate(async () => {
        const input = encodeURIComponent(
          JSON.stringify({ lat: 24.9572279, lng: 121.2404276, limit: 200 }),
        );
        const response = await fetch(`/api/trpc/places.forMap?input=${input}`);
        const body = (await response.json()) as { result?: { data?: unknown } };
        const data = body.result?.data as { items?: { lat: number; lng: number }[] } | undefined;
        const items = data?.items ?? [];
        const map = (window as unknown as MapWindow).__bmMap;
        if (items.length === 0 || map === undefined) return items.length;
        let south = Number.POSITIVE_INFINITY;
        let north = Number.NEGATIVE_INFINITY;
        let west = Number.POSITIVE_INFINITY;
        let east = Number.NEGATIVE_INFINITY;
        for (const place of items) {
          south = Math.min(south, place.lat);
          north = Math.max(north, place.lat);
          west = Math.min(west, place.lng);
          east = Math.max(east, place.lng);
        }
        map.fitBounds(
          [
            [west, south],
            [east, north],
          ],
          { padding: 48, duration: 0, maxZoom: 16 },
        );
        return items.length;
      });

      // Every visible place becomes a pin when `allPlaces=1`.
      await page.waitForFunction(
        (expected) => document.querySelectorAll('.bm-pin').length >= expected,
        placeCount,
        { timeout: 30_000 },
      );

      // Wait for every requested tile to arrive, then a beat for the raster.
      await page.evaluate(
        () =>
          new Promise<void>((resolvePromise) => {
            const map = (window as unknown as MapWindow).__bmMap;
            if (map === undefined) {
              resolvePromise();
              return;
            }
            map.once('idle', () => resolvePromise());
          }),
      );
      await delay(1_000);

      await mkdir(join(repoRoot, 'design/map-checks'), { recursive: true });
      await page.screenshot({ path: OUT_PATH });
      console.log(`captured ${OUT_PATH}`);
    } finally {
      await browser.close();
    }
  } finally {
    await stop(web);
    await stop(server);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
