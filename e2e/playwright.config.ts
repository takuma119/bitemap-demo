import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { chromiumFlags } from './chromium-flags';
import {
  MOCKWORLD_API_PORT,
  MOCKWORLD_BASE_URL,
  MOCKWORLD_WEB_PORT,
} from './lib/mockworld-constants';
import { PARITY_NOW_MS } from './lib/parity-data-constants';
import {
  PRESENCE_API_PORT,
  PRESENCE_LOG_DIR,
  PRESENCE_LOG_PATH,
  PRESENCE_WEB_PORT,
} from './lib/presence-constants';

/**
 * The contribution journey runs on its own mock-world instance whose clock is
 * frozen at the Monday noon the page clock uses. Open/closed labels and 至
 * HH:MM are server-computed, so without this a run at 04:00 Taipei would see a
 * place with 11:00–20:00 hours as closed. The default mock-world instance keeps
 * the real clock because the other specs rank against the world it seeded.
 *
 * The contribution ports derive from the prefixed base ports, so two workers
 * using different `PORT`/`WEB_PORT` pairs never share a server.
 */
const E2E_NOW_MS = Date.parse('2026-12-07T12:08:00+08:00');

const apiPort = process.env.PORT ?? '5181';
const webPort = process.env.WEB_PORT ?? '5180';
const parityApiPort = process.env.PARITY_API_PORT ?? '5193';
const parityWebPort = process.env.PARITY_WEB_PORT ?? '5192';
const contribApiPort = process.env.CONTRIB_API_PORT ?? String(Number(apiPort) + 2);
const contribWebPort = process.env.CONTRIB_WEB_PORT ?? String(Number(webPort) + 2);

const baseURL = `http://127.0.0.1:${webPort}`;
const serverHealthURL = `http://127.0.0.1:${apiPort}/healthz`;

/** The parity-data instance: the `seed:parity` world with a frozen clock. */
const parityBaseURL = `http://127.0.0.1:${parityWebPort}`;
const parityHealthURL = `http://127.0.0.1:${parityApiPort}/healthz`;

/** The contribution instance: a mock world with the page's frozen noon. */
const contribBaseURL = `http://127.0.0.1:${contribWebPort}`;
const contribHealthURL = `http://127.0.0.1:${contribApiPort}/healthz`;

/** The presence instance: a real-clock mock world whose log the spec reads. */
const presenceBaseURL = `http://127.0.0.1:${PRESENCE_WEB_PORT}`;
const presenceHealthURL = `http://127.0.0.1:${PRESENCE_API_PORT}/healthz`;

/** The mock-world journey: the in-process driver runs and the spec moves the clock. */
const mockworldHealthURL = `http://127.0.0.1:${MOCKWORLD_API_PORT}/healthz`;

/** A throwaway DB per port; `db:reset` (re)creates it before the server starts. */
const e2eDbPath = join(tmpdir(), `bitemap-e2e-${apiPort}.db`);
const parityDbPath = join(tmpdir(), `bitemap-e2e-${parityApiPort}.db`);
const contribDbPath = join(tmpdir(), `bitemap-e2e-contrib-${contribApiPort}.db`);
const presenceDbPath = join(tmpdir(), `bitemap-e2e-presence-${PRESENCE_API_PORT}.db`);
mkdirSync(PRESENCE_LOG_DIR, { recursive: true });
const mockworldDbPath = join(tmpdir(), `bitemap-e2e-mockworld-${MOCKWORLD_API_PORT}.db`);

function envWith(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );

  return { ...Object.fromEntries(inherited), ...extra };
}

export default defineConfig({
  metadata: { healthURL: serverHealthURL },
  testDir: './tests',
  workers: 2,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // Parity-data specs run only in their own project (against the parity
      // servers), and the contribution journey runs with its frozen clock.
      testIgnore: [
        '**/*.parity-data.spec.ts',
        '**/place-contrib.spec.ts',
        '**/presence.spec.ts',
        '**/*.presence.spec.ts',
        '**/*.mockworld.spec.ts',
        '**/*.prod.spec.ts',
      ],
      use: {
        launchOptions: { args: [...chromiumFlags] },
      },
    },
    {
      name: 'contrib',
      testMatch: '**/place-contrib.spec.ts',
      use: {
        baseURL: contribBaseURL,
        launchOptions: { args: [...chromiumFlags] },
      },
    },
    {
      name: 'parity-data',
      testMatch: '**/*.parity-data.spec.ts',
      use: {
        baseURL: parityBaseURL,
        launchOptions: { args: [...chromiumFlags] },
      },
    },
    {
      // The privacy journeys move the server clock through /api/dev/clock and
      // assert on the API's own log, so they get their own instance. The clock
      // offset is global to that server, hence one worker.
      name: 'presence',
      testMatch: ['**/presence.spec.ts', '**/*.presence.spec.ts'],
      workers: 1,
      use: {
        baseURL: presenceBaseURL,
        launchOptions: { args: [...chromiumFlags] },
      },
    },
    {
      // The mock-world journey: its server runs the in-process driver and the
      // spec moves that server's clock, so the instance is isolated and runs
      // one worker at a time.
      name: 'mockworld',
      testMatch: '**/*.mockworld.spec.ts',
      workers: 1,
      use: {
        baseURL: MOCKWORLD_BASE_URL,
        launchOptions: { args: [...chromiumFlags] },
      },
    },
  ],
  webServer: [
    {
      command:
        'pnpm --filter @bitemap/server db:reset && pnpm --filter @bitemap/server seed:mock && pnpm --filter @bitemap/server exec tsx src/index.ts',
      url: serverHealthURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({
        HOST: '127.0.0.1',
        PORT: apiPort,
        NODE_ENV: 'test',
        DEV_AUTH: '1',
        PUSH_TRANSPORT: 'fake',
        // Test-only VAPID public key (no private key needed with PUSH_TRANSPORT=fake).
        VAPID_PUBLIC_KEY:
          'BJpFB-Av1tl5AuNxw68XmTwpqWc04zprdZn9vI6eDkKr51ArMHruR8Z9elWv5_XDMi6mczPXAmQLzl0Shs8vaJc',
        // The mock driver moves strangers around the seeded world, which would
        // change ghost counts mid-spec; specs that need it opt in explicitly.
        MOCK_DRIVER: 'off',
        ROUTING_PROVIDER: 'fake',
        DB_PATH: e2eDbPath,
      }),
    },
    {
      command: 'pnpm --filter @bitemap/web exec vite',
      url: baseURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({ WEB_PORT: webPort, PORT: apiPort }),
    },
    {
      command:
        // `seed:parity-friends` is `seed:parity` plus WP3.5's friends rows
        // (the committed seed test still pins the seven-person v5 world).
        'pnpm --filter @bitemap/server db:reset && pnpm --filter @bitemap/server seed:parity-friends && pnpm --filter @bitemap/server exec tsx src/index.ts',
      url: parityHealthURL,
      reuseExistingServer: false,
      timeout: 90_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({
        HOST: '127.0.0.1',
        PORT: parityApiPort,
        NODE_ENV: 'test',
        DEV_AUTH: '1',
        PUSH_TRANSPORT: 'fake',
        MOCK_DRIVER: 'off',
        ROUTING_PROVIDER: 'fake',
        DB_PATH: parityDbPath,
        FIXED_NOW_MS: String(PARITY_NOW_MS),
      }),
    },
    {
      // Vite 8's per-project command lock forbids a second dev server for the
      // same checkout; the parity instance is an intentional second one.
      command: 'pnpm --filter @bitemap/web exec vite --bypass-lock',
      url: parityBaseURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({ WEB_PORT: parityWebPort, PORT: parityApiPort }),
    },
    {
      command:
        'pnpm --filter @bitemap/server db:reset && pnpm --filter @bitemap/server seed:mock && pnpm --filter @bitemap/server exec tsx src/index.ts',
      url: contribHealthURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({
        HOST: '127.0.0.1',
        PORT: contribApiPort,
        NODE_ENV: 'test',
        DEV_AUTH: '1',
        PUSH_TRANSPORT: 'fake',
        MOCK_DRIVER: 'off',
        ROUTING_PROVIDER: 'fake',
        DB_PATH: contribDbPath,
        FIXED_NOW_MS: String(E2E_NOW_MS),
      }),
    },
    {
      // The third Vite instance for this checkout also needs the lock bypass.
      command: 'pnpm --filter @bitemap/web exec vite --bypass-lock',
      url: contribBaseURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({ WEB_PORT: contribWebPort, PORT: contribApiPort }),
    },
    {
      // Both streams go to a known temp file so the spec can assert the
      // privacy engine never logs a coordinate.
      command: `node -e "require('node:fs').mkdirSync('${PRESENCE_LOG_DIR.replaceAll('\\', '\\\\')}',{recursive:true})" && pnpm --filter @bitemap/server db:reset && pnpm --filter @bitemap/server seed:mock && pnpm --filter @bitemap/server exec tsx src/index.ts > "${PRESENCE_LOG_PATH}" 2>&1`,
      url: presenceHealthURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({
        HOST: '127.0.0.1',
        PORT: PRESENCE_API_PORT,
        NODE_ENV: 'test',
        DEV_AUTH: '1',
        PUSH_TRANSPORT: 'fake',
        MOCK_DRIVER: 'off',
        ROUTING_PROVIDER: 'fake',
        LOG_LEVEL: 'info',
        DB_PATH: presenceDbPath,
      }),
    },
    {
      // The fourth Vite instance for this checkout also needs the lock bypass.
      command: 'pnpm --filter @bitemap/web exec vite --bypass-lock',
      url: presenceBaseURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({ WEB_PORT: PRESENCE_WEB_PORT, PORT: PRESENCE_API_PORT }),
    },
    {
      // The mock-world instance is the only one that runs the in-process driver
      // and keeps the real clock (the spec shifts it through /api/dev/clock).
      command:
        'pnpm --filter @bitemap/server db:reset && pnpm --filter @bitemap/server seed:mock && pnpm --filter @bitemap/server exec tsx src/index.ts',
      url: mockworldHealthURL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({
        HOST: '127.0.0.1',
        PORT: MOCKWORLD_API_PORT,
        NODE_ENV: 'test',
        DEV_AUTH: '1',
        PUSH_TRANSPORT: 'fake',
        MOCK_DRIVER: 'on',
        ROUTING_PROVIDER: 'fake',
        DB_PATH: mockworldDbPath,
      }),
    },
    {
      // The fifth Vite instance for this checkout also needs the lock bypass.
      command: 'pnpm --filter @bitemap/web exec vite --bypass-lock',
      url: MOCKWORLD_BASE_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: envWith({ WEB_PORT: MOCKWORLD_WEB_PORT, PORT: MOCKWORLD_API_PORT }),
    },
  ],
});
