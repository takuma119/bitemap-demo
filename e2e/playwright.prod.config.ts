import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { chromiumFlags } from './chromium-flags';

const port = process.env.PORT ?? '5182';
const baseURL = `http://127.0.0.1:${port}`;

/** A throwaway DB per port; `db:reset` (re)creates it before the server starts. */
const e2eDbPath = join(tmpdir(), `bitemap-e2e-${port}.db`);

function envWith(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );

  return { ...Object.fromEntries(inherited), ...extra };
}

/** Runs against the built server serving the built SPA on one port. */
export default defineConfig({
  metadata: { healthURL: `${baseURL}/healthz` },
  testDir: './tests',
  testMatch: /(realtime|smoke|pwa\.prod)\.spec\.ts$/,
  workers: 1,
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
      use: {
        launchOptions: { args: [...chromiumFlags] },
      },
    },
  ],
  webServer: {
    // Build the SPA with NODE_ENV=production (so no dev-only code ships) while the
    // server keeps NODE_ENV=test below, which allows DEV_AUTH.
    command: 'pnpm db:reset && NODE_ENV=production pnpm build && node apps/server/dist/index.js',
    cwd: '..',
    url: `${baseURL}/healthz`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: envWith({
      NODE_ENV: 'test',
      DEV_AUTH: '1',
      MOCK_DRIVER: 'off',
      ROUTING_PROVIDER: 'fake',
      HOST: '127.0.0.1',
      PORT: port,
      DB_PATH: e2eDbPath,
    }),
  },
});
