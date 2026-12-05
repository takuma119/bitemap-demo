import { createHash, randomBytes } from 'node:crypto';

/** The session cookie's name (`rules.md` §1). */
export const SESSION_COOKIE = 'bm_sid';

/** 30-day rolling expiry, in seconds. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/** Opaque session tokens, stored only as a hash. WP1 swaps in the DB store. */
export interface SessionStore {
  /** Creates a session for a user and returns the raw token exactly once. */
  create(userId: string): string;
  lookup(token: string): { userId: string } | null;
  delete(token: string): void;
}

/** In-memory store keyed by `sha256(token)`; raw tokens are never stored or logged. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { userId: string }>();

  create(userId: string): string {
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(hashToken(token), { userId });
    return token;
  }

  lookup(token: string): { userId: string } | null {
    const record = this.sessions.get(hashToken(token));
    return record ? { userId: record.userId } : null;
  }

  delete(token: string): void {
    this.sessions.delete(hashToken(token));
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

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
