import { APP_NAME } from '@bitemap/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from './app';
import { realClock } from './clock';
import { parseEnv } from './env';

const env = parseEnv();

if (env.DEV_AUTH && env.NODE_ENV === 'production') {
  process.stderr.write('Refusing to start: DEV_AUTH=1 is not allowed with NODE_ENV=production\n');
  process.exit(1);
}

const app = buildApp({
  logger: { level: env.LOG_LEVEL },
  clock: realClock,
  devAuth: env.DEV_AUTH,
  nodeEnv: env.NODE_ENV,
  cookieSecure: env.COOKIE_SECURE,
  webDist: env.WEB_DIST ?? defaultWebDist(),
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void shutdown(signal);
  });
}

try {
  const address = await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info({ app: APP_NAME, address, mode: env.NODE_ENV }, 'server listening');
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

/**
 * `dist/index.js` → `apps/web/dist`, and `src/index.ts` under tsx lands on the
 * same directory. Only used when the built SPA exists.
 */
function defaultWebDist(): string | undefined {
  const candidate = fileURLToPath(new URL('../../web/dist', import.meta.url));
  return existsSync(join(candidate, 'index.html')) ? candidate : undefined;
}
