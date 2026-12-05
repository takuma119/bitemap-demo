import { createHash, randomBytes } from 'node:crypto';

import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';

/** The session cookie's name (`rules.md` §1). */
export const SESSION_COOKIE = 'bm_sid';

/** 30-day rolling expiry, in seconds. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/** What a successful session lookup reports to the request context. */
export interface SessionLookup {
  userId: string;
  sessionId: string;
  expiresAt: number;
  /** True when this lookup extended the rolling expiry. */
  refreshed: boolean;
}

/** Opaque session tokens, stored only as a hash. WP1 swaps in the DB store. */
export interface SessionStore {
  /** Creates a session for a user and returns the raw token exactly once. */
  create(userId: string, meta?: { userAgent?: string | null }): string;
  lookup(token: string): SessionLookup | null;
  delete(token: string): void;
}

/** The sha256 hex stored in `sessions.token_hash`; the raw token is never stored. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** In-memory store keyed by `sha256(token)`; raw tokens are never stored or logged. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { userId: string }>();

  create(userId: string, meta?: { userAgent?: string | null }): string {
    void meta;
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(hashSessionToken(token), { userId });
    return token;
  }

  lookup(token: string): SessionLookup | null {
    const tokenHash = hashSessionToken(token);
    const record = this.sessions.get(tokenHash);
    return record
      ? {
          userId: record.userId,
          sessionId: tokenHash,
          expiresAt: Number.MAX_SAFE_INTEGER,
          refreshed: false,
        }
      : null;
  }

  delete(token: string): void {
    this.sessions.delete(hashSessionToken(token));
  }
}

/**
 * Database-backed session store: 30-day rolling expiry, extended at most once
 * per `SESSION_EXTEND_MIN_INTERVAL_MS`. Reads the injectable clock, never
 * `Date.now()`.
 */
export class DbSessionStore implements SessionStore {
  private readonly h: DbHandle;
  private readonly clock: Clock;

  constructor(h: DbHandle, clock: Clock) {
    this.h = h;
    this.clock = clock;
  }

  create(userId: string, meta?: { userAgent?: string | null }): string {
    void userId;
    void meta;
    throw new Error('not implemented');
  }

  lookup(token: string): SessionLookup | null {
    void token;
    throw new Error('not implemented');
  }

  delete(token: string): void {
    void token;
    throw new Error('not implemented');
  }
}

/** Reads one cookie value from a raw `Cookie` header, without the plugin decorators. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      // A malformed percent-encoded value is treated as no cookie.
      return undefined;
    }
  }
  return undefined;
}

/** Cookie attributes for `bm_sid`. */
export function sessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_S,
    secure,
  };
}
