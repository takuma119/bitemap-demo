/**
 * Key derivation for the social features (`rules.md` §3–§4, §6): presence
 * jitter, daily aliases, ghost ids and friend QR tokens all come from the
 * app-wide `APP_SECRET`, never from a random value per process.
 */
import { createHmac } from 'node:crypto';

/** The development/test app secret; never used when NODE_ENV=production. */
export const DEV_APP_SECRET = 'bitemap-dev-app-secret-0123456789abcdef';

/** One key per feature, so a leak in one purpose cannot forge another. */
export type KeyPurpose =
  'alias' | 'ghost' | 'jitter' | 'friend-qr' | 'meal-ref' | 'roulette' | 'oauth-state';

/** HMAC-SHA256(key = appSecret, message = `bitemap/<purpose>/v1`). */
export function deriveKey(appSecret: string, purpose: KeyPurpose): Buffer {
  return createHmac('sha256', appSecret).update(`bitemap/${purpose}/v1`).digest();
}

/** The keys every social feature needs, derived once per app. */
export interface AppKeys {
  alias: Buffer;
  ghost: Buffer;
  jitter: Buffer;
  friendQr: Buffer;
  /** HMAC key for the opaque per-meal member handle (`ref`). */
  mealRef: Buffer;
  /** HMAC key for the §8.5 roulette draw. */
  roulette: Buffer;
  /** Sealing key for the signed OAuth state cookie. */
  oauthState: Buffer;
}

export function deriveAppKeys(appSecret: string): AppKeys {
  return {
    alias: deriveKey(appSecret, 'alias'),
    ghost: deriveKey(appSecret, 'ghost'),
    jitter: deriveKey(appSecret, 'jitter'),
    friendQr: deriveKey(appSecret, 'friend-qr'),
    mealRef: deriveKey(appSecret, 'meal-ref'),
    roulette: deriveKey(appSecret, 'roulette'),
    oauthState: deriveKey(appSecret, 'oauth-state'),
  };
}
