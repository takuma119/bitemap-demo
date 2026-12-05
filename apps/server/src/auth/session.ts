import {
  SESSION_EXTEND_MIN_INTERVAL_MS,
  SESSION_TOKEN_BYTES,
  SESSION_TTL_MS,
  type Clock,
  type IdFactory,
} from '@bitemap/shared';
import { createHash, randomBytes } from 'node:crypto';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';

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

interface SessionRow {
  id: string;
  user_id: string;
  last_seen_at: number;
  expires_at: number;
  status: string;
}

/**
 * Database-backed session store: 30-day rolling expiry, extended at most once
 * per `SESSION_EXTEND_MIN_INTERVAL_MS`. Reads the injectable clock, never
 * `Date.now()`.
 */
export class DbSessionStore implements SessionStore {
  private readonly h: DbHandle;
  private readonly clock: Clock;
  private readonly ids: IdFactory;

  constructor(h: DbHandle, clock: Clock) {
    this.h = h;
    this.clock = clock;
    this.ids = createRuntimeIds(clock);
  }

  create(userId: string, meta?: { userAgent?: string | null }): string {
    const now = this.clock.now();
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    this.h.sqlite
      .prepare(
        `INSERT INTO sessions
          (id, user_id, token_hash, user_agent, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.ids.next(),
        userId,
        hashSessionToken(token),
        meta?.userAgent ?? null,
        now,
        now,
        now + SESSION_TTL_MS,
      );
    return token;
  }

  lookup(token: string): SessionLookup | null {
    const now = this.clock.now();
    const row = this.h.sqlite
      .prepare(
        `SELECT s.id, s.user_id, s.last_seen_at, s.expires_at, u.status
           FROM sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ?`,
      )
      .get(hashSessionToken(token)) as SessionRow | undefined;

    if (row === undefined) return null;
    if (row.status !== 'active') return null;
    if (now >= row.expires_at) return null;

    const refreshed = now - row.last_seen_at >= SESSION_EXTEND_MIN_INTERVAL_MS;
    if (refreshed) {
      this.h.sqlite
        .prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?')
        .run(now, now + SESSION_TTL_MS, row.id);
    }

    return {
      userId: row.user_id,
      sessionId: row.id,
      expiresAt: refreshed ? now + SESSION_TTL_MS : row.expires_at,
      refreshed,
    };
  }

  delete(token: string): void {
    this.h.sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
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
