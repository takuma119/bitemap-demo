/**
 * The mock-world e2e instance (WP3.9): ports derive from the base pair (+6) so
 * two workers using different PORT/WEB_PORT never share a server. It is the
 * only instance whose server runs the in-process mock driver and whose clock a
 * spec moves through /api/dev/clock.
 */
import process from 'node:process';

const baseApiPort = Number(process.env.PORT ?? '5181');
const baseWebPort = Number(process.env.WEB_PORT ?? '5180');

export const MOCKWORLD_API_PORT = process.env.MOCKWORLD_API_PORT ?? String(baseApiPort + 6);
export const MOCKWORLD_WEB_PORT = process.env.MOCKWORLD_WEB_PORT ?? String(baseWebPort + 6);
export const MOCKWORLD_BASE_URL = `http://127.0.0.1:${MOCKWORLD_WEB_PORT}`;
