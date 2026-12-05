import { APP_NAME } from '@bitemap/shared';

import { buildApp } from './app';
import { parseEnv } from './env';

const env = parseEnv();
const app = buildApp({ logger: { level: env.LOG_LEVEL } });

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
