import { APP_NAME, type Clock } from '@bitemap/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from './app';
import { createFirebaseVerifier, type FirebaseAuthConfig } from './auth/firebase';
import { createOAuthClient, type OAuthConfig, type OAuthProviderCredentials } from './auth/oauth';
import { DevSmsAdapter } from './auth/sms';
import { serverClock } from './clock';
import { migrateDb, openDb } from './db';
import { resolveDbPath } from './db/paths';
import { parseEnv } from './env';
import { FakePushTransport } from './notifications/fake-push';
import type { PushTransport } from './notifications/notify';
import { WebPushTransport } from './notifications/web-push';
import { FakeRoutingProvider } from './routing/fake';
import { OsrmFootProvider } from './routing/osrm';

const env = parseEnv();

if (env.DEV_AUTH && env.NODE_ENV === 'production') {
  process.stderr.write('Refusing to start: DEV_AUTH=1 is not allowed with NODE_ENV=production\n');
  process.exit(1);
}

let clock: Clock;
try {
  clock = serverClock({
    fixedNowMs: env.FIXED_NOW_MS,
    devAuth: env.DEV_AUTH,
    nodeEnv: env.NODE_ENV,
  });
} catch (error) {
  process.stderr.write(`Refusing to start: ${(error as Error).message}\n`);
  process.exit(1);
}

const db = openDb(resolveDbPath());
migrateDb(db);

const sms = new DevSmsAdapter({
  clock,
  nodeEnv: env.NODE_ENV,
  log: (line) => process.stdout.write(`${line}\n`),
});

const push: PushTransport | null =
  env.PUSH_TRANSPORT === 'webpush' && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? new WebPushTransport({
        subject: env.VAPID_SUBJECT,
        publicKey: env.VAPID_PUBLIC_KEY,
        privateKey: env.VAPID_PRIVATE_KEY,
      })
    : env.PUSH_TRANSPORT === 'fake'
      ? new FakePushTransport()
      : null;

const firebase: FirebaseAuthConfig | null =
  env.FIREBASE_PROJECT_ID !== null &&
  env.FIREBASE_API_KEY !== null &&
  env.FIREBASE_AUTH_DOMAIN !== null
    ? {
        projectId: env.FIREBASE_PROJECT_ID,
        apiKey: env.FIREBASE_API_KEY,
        authDomain: env.FIREBASE_AUTH_DOMAIN,
        verifier: createFirebaseVerifier({ projectId: env.FIREBASE_PROJECT_ID, clock }),
      }
    : null;

// LINE/Google sign-in is on as soon as either channel is configured. The
// callback URL must be publicly reachable, so production needs PUBLIC_ORIGIN.
const lineCredentials: OAuthProviderCredentials | null =
  env.LINE_CHANNEL_ID !== null && env.LINE_CHANNEL_SECRET !== null
    ? { clientId: env.LINE_CHANNEL_ID, clientSecret: env.LINE_CHANNEL_SECRET }
    : null;
const googleCredentials: OAuthProviderCredentials | null =
  env.GOOGLE_CLIENT_ID !== null && env.GOOGLE_CLIENT_SECRET !== null
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : null;
const oauth: OAuthConfig | null =
  lineCredentials === null && googleCredentials === null
    ? null
    : {
        publicOrigin: env.PUBLIC_ORIGIN ?? `http://${env.HOST}:${env.PORT}`,
        line: lineCredentials,
        google: googleCredentials,
        client: createOAuthClient({
          line: lineCredentials,
          google: googleCredentials,
          clock,
        }),
      };

const app = buildApp({
  logger: { level: env.LOG_LEVEL },
  clock,
  devAuth: env.DEV_AUTH,
  nodeEnv: env.NODE_ENV,
  cookieSecure: env.COOKIE_SECURE,
  webDist: env.WEB_DIST ?? defaultWebDist(),
  db,
  sms,
  firebase,
  oauth,
  otpPepper: env.OTP_PEPPER,
  appSecret: env.APP_SECRET,
  otpFixedCode: env.OTP_FIXED_CODE,
  trustProxy: env.TRUST_PROXY,
  mockWorld: env.mockWorld,
  mockDriver: env.mockDriver ? 'auto' : 'off',
  jobs: 'auto',
  visitTicker: 'auto',
  routing: env.ROUTING_PROVIDER === 'osrm' ? new OsrmFootProvider() : new FakeRoutingProvider(),
  push,
  vapidPublicKey: env.VAPID_PUBLIC_KEY,
  mapTileOrigins: env.MAP_TILE_ORIGINS,
});

app.log.info(`phone auth: ${firebase === null ? 'otp' : 'firebase'}`);

// Provider names only: never ids, secrets or callback URLs.
if (oauth !== null) {
  const enabled = [
    oauth.line === null ? null : 'line',
    oauth.google === null ? null : 'google',
  ].filter((name) => name !== null);
  app.log.info(`oauth providers: ${enabled.join(', ')}`);
}

if (
  firebase === null &&
  env.NODE_ENV === 'production' &&
  env.SMS_PROVIDER === 'dev' &&
  env.OTP_FIXED_CODE === null
) {
  app.log.warn(
    'SMS_PROVIDER=dev without OTP_FIXED_CODE in production: sign-in cannot work without a real SMS provider or a fixed demo code',
  );
}

let closing = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  db.close();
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
  await app.close();
  db.close();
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
