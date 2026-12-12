import { MAP_TILE_ORIGINS } from '@bitemap/shared';
import { z } from 'zod';

import { DEV_OTP_PEPPER } from './auth/otp';
import { DEV_APP_SECRET } from './secrets';

/** An env value that treats an empty string (an unset `.env` line) as absent. */
function optionalString(min = 1) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(min).optional(),
  );
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5181),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DEV_AUTH: z.enum(['0', '1']).default('0'),
  /** Optional override; defaults to true iff NODE_ENV is production. */
  COOKIE_SECURE: z.enum(['0', '1']).optional(),
  /** Built SPA directory; defaults to `apps/web/dist` when it exists. */
  WEB_DIST: optionalString(),
  /** HMAC key for OTP hashes; required in production, dev/test default below. */
  OTP_PEPPER: optionalString(),
  /** App-wide HMAC key for aliases, ghosts, jitter and QR tokens; min 32 chars. */
  APP_SECRET: optionalString(32),
  /** D4 demo builds: every OTP equals this 6-digit code. */
  OTP_FIXED_CODE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .regex(/^\d{6}$/, 'OTP_FIXED_CODE must be exactly 6 digits')
      .optional(),
  ),
  /**
   * Phase 6: Firebase Phone Auth. All three are optional; the project id and
   * the API key must be set together (the web client reads them from
   * `auth.config`, never from its own build).
   */
  FIREBASE_PROJECT_ID: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'FIREBASE_PROJECT_ID is not a project id')
      .optional(),
  ),
  FIREBASE_API_KEY: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{20,100}$/, 'FIREBASE_API_KEY is not an API key')
      .optional(),
  ),
  FIREBASE_AUTH_DOMAIN: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .regex(
        /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/,
        'FIREBASE_AUTH_DOMAIN is not a hostname',
      )
      .optional(),
  ),
  /**
   * Public base URL of this deployment, used to build OAuth callback URLs
   * (`https://bitemap.example`). Optional in development (it defaults to the
   * listening address); required in production when OAuth is configured.
   */
  PUBLIC_ORIGIN: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .refine((value) => {
        try {
          const url = new URL(value);
          if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
          return url.origin === value.replace(/\/+$/, '');
        } catch {
          return false;
        }
      }, 'PUBLIC_ORIGIN must be an http:// or https:// origin')
      .transform((value) => value.replace(/\/+$/, ''))
      .optional(),
  ),
  /** LINE Login channel credentials; both or neither. */
  LINE_CHANNEL_ID: optionalString(),
  LINE_CHANNEL_SECRET: optionalString(),
  /** Google OAuth client credentials; both or neither. */
  GOOGLE_CLIENT_ID: optionalString(),
  GOOGLE_CLIENT_SECRET: optionalString(),
  /** SMS provider; only `dev` is implemented in v1. */
  SMS_PROVIDER: z.enum(['dev']).default('dev'),
  /** Walking-route provider: `osrm` (FOSSGIS OSRM foot) or `fake` (offline). */
  ROUTING_PROVIDER: z.enum(['osrm', 'fake']).default('osrm'),
  /** `1` makes Fastify trust X-Forwarded-For (behind a reverse proxy). */
  TRUST_PROXY: z.enum(['0', '1']).default('0'),
  /** Global mock world switch (`rules.md` §20.4); `off` hides every persona row. */
  MOCK_WORLD: z.enum(['on', 'off']).default('on'),
  /** In-process mock driver (`rules.md` §20.3); inert when `MOCK_WORLD=off`. */
  MOCK_DRIVER: z.enum(['on', 'off']).default('on'),
  /**
   * Staging-only stage-demo scenario (`DEMO_SCENARIO=on`): the `demo.resetScenario`
   * 1-tap reset, the automatic 8 s dwell and the 24/7 rehearsal guard. Strictly
   * opt-in; never enabled by default.
   */
  DEMO_SCENARIO: z.enum(['on', 'off']).default('off'),
  /**
   * Freezes the injected server clock at this epoch-ms instant. Dev/test only,
   * honoured only with DEV_AUTH=1; the server refuses to start otherwise.
   */
  FIXED_NOW_MS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().nonnegative().optional(),
  ),
  /** Web Push VAPID keys and transport selection (WP6.1). */
  VAPID_PUBLIC_KEY: optionalString(),
  VAPID_PRIVATE_KEY: optionalString(),
  VAPID_SUBJECT: optionalString().default('mailto:admin@bitemap.invalid'),
  PUSH_TRANSPORT: z.enum(['webpush', 'fake', 'off']).optional(),
  /** Comma-separated tile origins allowed in CSP; defaults to `MAP_TILE_ORIGINS`. */
  MAP_TILE_ORIGINS: optionalString(),
});

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  HOST: string;
  PORT: number;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  DEV_AUTH: boolean;
  COOKIE_SECURE: boolean;
  WEB_DIST?: string;
  OTP_PEPPER: string;
  /** HMAC key for social keys; `DEV_APP_SECRET` outside production. */
  APP_SECRET: string;
  OTP_FIXED_CODE: string | null;
  /** Firebase Phone Auth, or `null` for the dev OTP flow. */
  FIREBASE_PROJECT_ID: string | null;
  FIREBASE_API_KEY: string | null;
  FIREBASE_AUTH_DOMAIN: string | null;
  /** Public base URL for OAuth callbacks, or `null` to derive it from HOST:PORT. */
  PUBLIC_ORIGIN: string | null;
  LINE_CHANNEL_ID: string | null;
  LINE_CHANNEL_SECRET: string | null;
  GOOGLE_CLIENT_ID: string | null;
  GOOGLE_CLIENT_SECRET: string | null;
  SMS_PROVIDER: 'dev';
  ROUTING_PROVIDER: 'osrm' | 'fake';
  TRUST_PROXY: boolean;
  mockWorld: boolean;
  mockDriver: boolean;
  /** Stage-demo scenario switch (`DEMO_SCENARIO`); false unless explicitly `on`. */
  demoScenario: boolean;
  FIXED_NOW_MS: number | null;
  VAPID_PUBLIC_KEY: string | null;
  VAPID_PRIVATE_KEY: string | null;
  VAPID_SUBJECT: string;
  PUSH_TRANSPORT: 'webpush' | 'fake' | 'off';
  MAP_TILE_ORIGINS: string[];
}

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const value = envSchema.parse(source);
  if (value.NODE_ENV === 'production' && value.OTP_PEPPER === undefined) {
    throw new Error('OTP_PEPPER is required when NODE_ENV=production');
  }
  if (value.NODE_ENV === 'production' && value.APP_SECRET === undefined) {
    throw new Error('APP_SECRET is required when NODE_ENV=production');
  }
  const devAuth = value.DEV_AUTH === '1';
  const hasVapidKeys =
    value.VAPID_PUBLIC_KEY !== undefined && value.VAPID_PRIVATE_KEY !== undefined;
  const pushTransport = value.PUSH_TRANSPORT ?? (hasVapidKeys ? 'webpush' : 'off');
  if (pushTransport === 'fake' && !devAuth) {
    throw new Error('PUSH_TRANSPORT=fake is only allowed with DEV_AUTH=1');
  }
  if (pushTransport === 'webpush' && !hasVapidKeys) {
    throw new Error('PUSH_TRANSPORT=webpush requires VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY');
  }
  const hasFirebaseProject = value.FIREBASE_PROJECT_ID !== undefined;
  const hasFirebaseApiKey = value.FIREBASE_API_KEY !== undefined;
  if (hasFirebaseProject !== hasFirebaseApiKey) {
    throw new Error('FIREBASE_PROJECT_ID and FIREBASE_API_KEY must be set together');
  }
  const firebaseAuthDomain =
    value.FIREBASE_PROJECT_ID === undefined
      ? null
      : (value.FIREBASE_AUTH_DOMAIN ?? `${value.FIREBASE_PROJECT_ID}.firebaseapp.com`);
  if ((value.LINE_CHANNEL_ID === undefined) !== (value.LINE_CHANNEL_SECRET === undefined)) {
    throw new Error('LINE_CHANNEL_ID and LINE_CHANNEL_SECRET must be set together');
  }
  if ((value.GOOGLE_CLIENT_ID === undefined) !== (value.GOOGLE_CLIENT_SECRET === undefined)) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together');
  }
  const oauthConfigured =
    value.LINE_CHANNEL_ID !== undefined || value.GOOGLE_CLIENT_ID !== undefined;
  if (value.NODE_ENV === 'production' && oauthConfigured && value.PUBLIC_ORIGIN === undefined) {
    throw new Error('PUBLIC_ORIGIN is required when NODE_ENV=production and OAuth is configured');
  }
  return {
    NODE_ENV: value.NODE_ENV,
    HOST: value.HOST,
    PORT: value.PORT,
    LOG_LEVEL: value.LOG_LEVEL,
    DEV_AUTH: devAuth,
    COOKIE_SECURE:
      value.COOKIE_SECURE === undefined
        ? value.NODE_ENV === 'production'
        : value.COOKIE_SECURE === '1',
    WEB_DIST: value.WEB_DIST,
    OTP_PEPPER: value.OTP_PEPPER ?? DEV_OTP_PEPPER,
    APP_SECRET: value.APP_SECRET ?? DEV_APP_SECRET,
    OTP_FIXED_CODE: value.OTP_FIXED_CODE ?? null,
    FIREBASE_PROJECT_ID: value.FIREBASE_PROJECT_ID ?? null,
    FIREBASE_API_KEY: value.FIREBASE_API_KEY ?? null,
    FIREBASE_AUTH_DOMAIN: firebaseAuthDomain,
    PUBLIC_ORIGIN: value.PUBLIC_ORIGIN ?? null,
    LINE_CHANNEL_ID: value.LINE_CHANNEL_ID ?? null,
    LINE_CHANNEL_SECRET: value.LINE_CHANNEL_SECRET ?? null,
    GOOGLE_CLIENT_ID: value.GOOGLE_CLIENT_ID ?? null,
    GOOGLE_CLIENT_SECRET: value.GOOGLE_CLIENT_SECRET ?? null,
    SMS_PROVIDER: value.SMS_PROVIDER,
    ROUTING_PROVIDER: value.ROUTING_PROVIDER,
    TRUST_PROXY: value.TRUST_PROXY === '1',
    mockWorld: value.MOCK_WORLD === 'on',
    mockDriver: value.MOCK_DRIVER === 'on',
    demoScenario: value.DEMO_SCENARIO === 'on',
    FIXED_NOW_MS: value.FIXED_NOW_MS ?? null,
    VAPID_PUBLIC_KEY: value.VAPID_PUBLIC_KEY ?? null,
    VAPID_PRIVATE_KEY: value.VAPID_PRIVATE_KEY ?? null,
    VAPID_SUBJECT: value.VAPID_SUBJECT ?? 'mailto:admin@bitemap.invalid',
    PUSH_TRANSPORT: pushTransport,
    MAP_TILE_ORIGINS:
      value.MAP_TILE_ORIGINS === undefined
        ? [...MAP_TILE_ORIGINS]
        : value.MAP_TILE_ORIGINS.split(',')
            .map((origin) => origin.trim())
            .filter(Boolean),
  };
}
