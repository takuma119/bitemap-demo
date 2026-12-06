import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { chromiumFlags } from './chromium-flags';

const apiPort = process.env.PORT ?? '5181';
const webPort = process.env.WEB_PORT ?? '5180';

const baseURL = `http://127.0.0.1:${webPort}`;
const serverHealthURL = `http://127.0.0.1:${apiPort}/healthz`;

/** A throwaway DB per port; `db:reset` (re)creates it before the server starts. */
const e2eDbPath = join(tmpdir(), `bitemap-e2e-${apiPort}.db`);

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
      use: {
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
  ],
});
