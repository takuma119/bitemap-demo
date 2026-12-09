/**
 * Production boot smoke test: the esbuild bundle must start with the mock world
 * on and find its seed JSON from `dist/seed` (WP6.3). Regressions here crashed
 * `node apps/server/dist/index.js` with ENOENT before it could listen.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

const SERVER_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST_INDEX = join(SERVER_ROOT, 'dist', 'index.js');

/** A port the OS reported free; the child binds it a moment later. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('could not read a free port')));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealthz(url: string, child: ChildProcess, output: () => string) {
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited early (code ${child.exitCode}):\n${output()}`);
    }
    try {
      const response = await fetch(url);
      if (response.status === 200) return await response.json();
    } catch {
      // Not listening yet.
    }
    await sleep(150);
  }
  throw new Error(`server did not answer /healthz in time:\n${output()}`);
}

/** Resolves when the child exits, or with `null` after `ms`. */
function waitForExit(child: ChildProcess, ms: number): Promise<number | null> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    const timer = setTimeout(() => resolve(null), ms);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

describe('dist boot', () => {
  let tempDir: string | null = null;
  let child: ChildProcess | null = null;

  afterAll(() => {
    if (child !== null && child.exitCode === null) child.kill('SIGKILL');
    child = null;
    if (tempDir !== null) rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  });

  it('starts the bundle with the mock world on and answers /healthz', async () => {
    // `pnpm check` runs tests before the build; produce the bundle if needed.
    if (!existsSync(DIST_INDEX)) {
      execFileSync(process.execPath, ['build.mjs'], {
        cwd: SERVER_ROOT,
        stdio: 'pipe',
        timeout: 120_000,
      });
    }
    expect(existsSync(DIST_INDEX)).toBe(true);
    expect(existsSync(join(SERVER_ROOT, 'dist', 'seed', 'streets.json'))).toBe(true);

    tempDir = mkdtempSync(join(tmpdir(), 'bitemap-dist-boot-'));
    const port = await freePort();

    let stdout = '';
    let stderr = '';
    child = spawn(process.execPath, [DIST_INDEX], {
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        DATA_DIR: tempDir,
        LOG_LEVEL: 'warn',
        MOCK_WORLD: 'on',
        MOCK_DRIVER: 'on',
        ROUTING_PROVIDER: 'fake',
        PUSH_TRANSPORT: 'off',
        DEV_AUTH: '0',
        OTP_PEPPER: 'dist-boot-otp-pepper',
        APP_SECRET: 'dist-boot-app-secret-0123456789ab',
      },
    });
    const output = () => `${stdout}\n${stderr}`.trim();
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-8000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-8000);
    });

    const body = await waitForHealthz(`http://127.0.0.1:${port}/healthz`, child, output);
    expect(body).toEqual({ ok: true });

    child.kill('SIGTERM');
    const code = await waitForExit(child, 15_000);
    if (code === null) {
      child.kill('SIGKILL');
      throw new Error(`server did not exit after SIGTERM:\n${output()}`);
    }
    expect(code).toBe(0);
  }, 120_000);
});
