/**
 * The presence e2e instance: ports derive from the base pair (+4) so two
 * workers using different PORT/WEB_PORT never share a server, and the API's
 * stdout/stderr land in a known log the spec can assert on.
 */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import process from 'node:process';

const baseApiPort = Number(process.env.PORT ?? '5181');
const baseWebPort = Number(process.env.WEB_PORT ?? '5180');

export const PRESENCE_API_PORT = process.env.PRESENCE_API_PORT ?? String(baseApiPort + 4);
export const PRESENCE_WEB_PORT = process.env.PRESENCE_WEB_PORT ?? String(baseWebPort + 4);
export const PRESENCE_BASE_URL = `http://127.0.0.1:${PRESENCE_WEB_PORT}`;

/** Inside the worktree (gitignored): Playwright wipes test-results/ at start. */
export const PRESENCE_LOG_DIR = fileURLToPath(new URL('../.logs', import.meta.url));

/** The API server writes both streams here; the spec asserts no coordinates. */
export const PRESENCE_LOG_PATH = join(PRESENCE_LOG_DIR, `presence-api-${PRESENCE_API_PORT}.log`);

/** 校門口: every presence user starts within 150 m of this point. */
export const PRESENCE_GATE = { lat: 24.957228, lng: 121.240428 } as const;
