import {
  DAY_MS,
  HOUR_MS,
  OTP_CODE_DIGITS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_MS,
  OTP_SENDS_PER_IP_PER_HOUR,
  OTP_SENDS_PER_PHONE_PER_DAY,
  OTP_SENDS_PER_PHONE_PER_HOUR,
  OTP_TTL_MS,
  normalizePhone,
  type Clock,
} from '@bitemap/shared';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import type { SessionStore } from './session';
import type { SmsAdapter } from './sms';

/** The dev/test default pepper; production must supply `OTP_PEPPER`. */
export const DEV_OTP_PEPPER = 'bitemap-dev-only-otp-pepper';

/** Lowercase base32 alphabet for generated handles. */
const HANDLE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** Handle length after the leading `u`. */
const HANDLE_RANDOM_CHARS = 10;

/** Every failure the OTP endpoints can report to the client. */
export type AuthErrorCode =
  | 'INVALID_PHONE'
  | 'RESEND_TOO_SOON'
  | 'RATE_LIMITED'
  | 'NO_ACTIVE_CODE'
  | 'CODE_EXPIRED'
  | 'CODE_WRONG'
  | 'TOO_MANY_ATTEMPTS'
  | 'ACCOUNT_DISABLED'
  | 'SMS_FAILED'
  | 'FIREBASE_TOKEN_INVALID'
  | 'FIREBASE_UNAVAILABLE'
  | 'PROVIDER_DISABLED';

/** Which send-rate window a RATE_LIMITED error came from. */
export type RateLimitScope = 'phone_hour' | 'phone_day' | 'ip_hour';

/** A domain auth failure; the tRPC layer maps it to an HTTP status. */
export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly retryAt?: number;
  readonly attemptsLeft?: number;
  readonly scope?: RateLimitScope;

  constructor(
    code: AuthErrorCode,
    details: { retryAt?: number; attemptsLeft?: number; scope?: RateLimitScope } = {},
  ) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
    this.retryAt = details.retryAt;
    this.attemptsLeft = details.attemptsLeft;
    this.scope = details.scope;
  }
}

/** Everything the OTP service needs, injected so tests control time and SMS. */
export interface OtpDeps {
  h: DbHandle;
  clock: Clock;
  sms: SmsAdapter;
  sessions: SessionStore;
  /** HMAC key for `code_hash` and `ip_hash`. */
  pepper: string;
  /** D4 demo builds: every issued code equals this. */
  fixedCode?: string | null;
  /** Default: crypto.randomInt → 6 digits, zero-padded. */
  generateCode?: () => string;
  /**
   * Local development only (`NODE_ENV=development`, wired in `root.ts`): any
   * non-empty phone number and any non-empty code sign in, and the resend and
   * rate limits are skipped. Production and tests keep strict validation.
   */
  devAcceptAny?: boolean;
}

/**
 * Resolves a phone input to its stored E.164 value. Strict mode accepts only
 * Taiwan mobiles (`normalizePhone`); development additionally accepts any
 * other non-empty input deterministically (`+<digits>` for plausible digit
 * strings, `+dev-<compact>` otherwise) so the same string always signs into
 * the same dev user. Only an empty (after trimming) input resolves to `null`
 * in dev mode.
 */
export function resolvePhoneE164(raw: string, devAcceptAny: boolean): string | null {
  const normalized = normalizePhone(raw);
  if (normalized !== null) return normalized;
  if (!devAcceptAny) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const compact = trimmed.replace(/[\s\-()]/g, '');
  if (/^\+\d{3,15}$/.test(compact)) return compact;
  if (/^\d{3,15}$/.test(compact)) return `+${compact}`;
  return `+dev-${compact.slice(0, 32)}`;
}

export async function requestOtp(
  deps: OtpDeps,
  input: { phone: string; ip: string },
): Promise<{ phoneE164: string; resendAt: number; expiresAt: number }> {
  const phoneE164 = resolvePhoneE164(input.phone, deps.devAcceptAny === true);
  if (phoneE164 === null) throw new AuthError('INVALID_PHONE');

  const now = deps.clock.now();
  const ids = createRuntimeIds(deps.clock);
  const resendAt = now + OTP_RESEND_MS;
  const expiresAt = now + OTP_TTL_MS;
  const code = deps.generateCode ? deps.generateCode() : (deps.fixedCode ?? generateOtpCode());
  const sentAt = now;

  const otpId = deps.h.sqlite.transaction(() => {
    // Development accepts any phone/code with no opt-in, so it never surfaces
    // the resend window or the send caps as 429s while iterating locally.
    if (deps.devAcceptAny !== true) {
      enforceResendWindow(deps.h, phoneE164, now);
      enforceRateLimits(deps.h, phoneE164, hashOtpInput(deps.pepper, input.ip), now);
    }

    const id = ids.next();
    deps.h.sqlite
      .prepare(
        `INSERT INTO otp_codes
          (id, phone_e164, code_hash, sent_at, expires_at, attempts, consumed_at, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
      )
      .run(
        id,
        phoneE164,
        hashOtpInput(deps.pepper, `${phoneE164}:${code}`),
        sentAt,
        expiresAt,
        hashOtpInput(deps.pepper, input.ip),
        now,
      );
    return id;
  })();

  try {
    await deps.sms.sendOtp(phoneE164, code);
  } catch {
    deps.h.sqlite.prepare('DELETE FROM otp_codes WHERE id = ?').run(otpId);
    throw new AuthError('SMS_FAILED');
  }

  return { phoneE164, resendAt, expiresAt };
}

/** The result of the verify transaction; errors are thrown after it commits. */
export type VerifyOutcome =
  { ok: true; userId: string; isNew: boolean; token: string } | { ok: false; error: AuthError };

export async function verifyOtp(
  deps: OtpDeps,
  input: { phone: string; code: string; userAgent?: string | null },
): Promise<{ userId: string; isNew: boolean; token: string }> {
  const devAcceptAny = deps.devAcceptAny === true;
  const phoneE164 = resolvePhoneE164(input.phone, devAcceptAny);
  if (phoneE164 === null) throw new AuthError('INVALID_PHONE');
  if (devAcceptAny && input.code.trim().length === 0) throw new AuthError('CODE_WRONG');

  const now = deps.clock.now();
  const ids = createRuntimeIds(deps.clock);
  const consume = deps.h.sqlite.transaction((): VerifyOutcome => {
    if (devAcceptAny) {
      // Any non-empty code signs in: consume the latest active code if one
      // exists, then sign in without NO_ACTIVE_CODE / CODE_EXPIRED /
      // TOO_MANY_ATTEMPTS / CODE_WRONG failures. Banned or deleted accounts
      // still fail with ACCOUNT_DISABLED inside `signInVerifiedPhoneInTx`.
      const active = deps.h.sqlite
        .prepare(
          `SELECT id FROM otp_codes
            WHERE phone_e164 = ? AND consumed_at IS NULL
            ORDER BY sent_at DESC, rowid DESC
            LIMIT 1`,
        )
        .get(phoneE164) as { id: string } | undefined;
      if (active !== undefined) {
        deps.h.sqlite
          .prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
          .run(now, active.id);
      }
      return signInVerifiedPhoneInTx(
        deps.h,
        deps.sessions,
        phoneE164,
        now,
        () => ids.next(),
        input.userAgent ?? null,
      );
    }

    const row = deps.h.sqlite
      .prepare(
        `SELECT id, code_hash, expires_at, attempts
           FROM otp_codes
          WHERE phone_e164 = ? AND consumed_at IS NULL
          ORDER BY sent_at DESC, rowid DESC
          LIMIT 1`,
      )
      .get(phoneE164) as
      { id: string; code_hash: string; expires_at: number; attempts: number } | undefined;

    if (row === undefined) return { ok: false, error: new AuthError('NO_ACTIVE_CODE') };
    if (now >= row.expires_at) return { ok: false, error: new AuthError('CODE_EXPIRED') };
    if (row.attempts >= OTP_MAX_ATTEMPTS) {
      return { ok: false, error: new AuthError('TOO_MANY_ATTEMPTS') };
    }

    const expected = hashOtpInput(deps.pepper, `${phoneE164}:${input.code}`);
    if (!constantTimeEqual(row.code_hash, expected)) {
      const attempts = row.attempts + 1;
      deps.h.sqlite.prepare('UPDATE otp_codes SET attempts = ? WHERE id = ?').run(attempts, row.id);
      return {
        ok: false,
        error: new AuthError('CODE_WRONG', {
          attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - attempts),
        }),
      };
    }

    deps.h.sqlite
      .prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
      .run(now, row.id);

    return signInVerifiedPhoneInTx(
      deps.h,
      deps.sessions,
      phoneE164,
      now,
      () => ids.next(),
      input.userAgent ?? null,
    );
  });

  const outcome = await Promise.resolve().then(consume);
  if (!outcome.ok) throw outcome.error;
  return { userId: outcome.userId, isNew: outcome.isNew, token: outcome.token };
}

/**
 * Signs a verified phone in inside the caller's transaction: a banned or
 * deleted account fails with ACCOUNT_DISABLED, a new phone gets a user plus the
 * profile stub onboarding needs, and an existing user gets a fresh session
 * (earlier sessions stay valid). Shared by `verifyOtp` and
 * `verifyFirebasePhone` so both paths create exactly the same rows.
 */
export function signInVerifiedPhoneInTx(
  h: DbHandle,
  sessions: SessionStore,
  phoneE164: string,
  now: number,
  newId: () => string,
  userAgent: string | null,
): VerifyOutcome {
  const existing = h.sqlite
    .prepare('SELECT id, status, deleted_at FROM users WHERE phone_e164 = ?')
    .get(phoneE164) as { id: string; status: string; deleted_at: number | null } | undefined;

  let userId: string;
  let isNew = false;
  if (existing !== undefined) {
    if (existing.status !== 'active' || existing.deleted_at !== null) {
      return { ok: false, error: new AuthError('ACCOUNT_DISABLED') };
    }
    userId = existing.id;
  } else {
    userId = createUserWithProfile(h, phoneE164, now, newId());
    isNew = true;
  }

  const token = sessions.create(userId, { userAgent });
  return { ok: true, userId, isNew, token };
}

/** `crypto.randomInt` zero-padded to `OTP_CODE_DIGITS`. */
function generateOtpCode(): string {
  return String(randomInt(0, 10 ** OTP_CODE_DIGITS)).padStart(OTP_CODE_DIGITS, '0');
}

/** HMAC-SHA256(pepper, value) as lowercase hex. */
function hashOtpInput(pepper: string, value: string): string {
  return createHmac('sha256', pepper).update(value).digest('hex');
}

/** Constant-time hash comparison; lengths always match for SHA-256 hex. */
function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Throws RESEND_TOO_SOON when the last code was sent under a minute ago. */
function enforceResendWindow(h: DbHandle, phoneE164: string, now: number): void {
  const row = h.sqlite
    .prepare(
      'SELECT sent_at FROM otp_codes WHERE phone_e164 = ? ORDER BY sent_at DESC, rowid DESC LIMIT 1',
    )
    .get(phoneE164) as { sent_at: number } | undefined;
  if (row !== undefined && now - row.sent_at < OTP_RESEND_MS) {
    throw new AuthError('RESEND_TOO_SOON', { retryAt: row.sent_at + OTP_RESEND_MS });
  }
}

/** Hourly/daily per-phone caps and the hourly per-IP cap. */
function enforceRateLimits(h: DbHandle, phoneE164: string, ipHash: string, now: number): void {
  const phoneHour = countSends(h, 'phone_e164', phoneE164, now - HOUR_MS);
  if (phoneHour.count >= OTP_SENDS_PER_PHONE_PER_HOUR) {
    throw new AuthError('RATE_LIMITED', {
      scope: 'phone_hour',
      retryAt: (phoneHour.first ?? now) + HOUR_MS,
    });
  }

  const phoneDay = countSends(h, 'phone_e164', phoneE164, now - DAY_MS);
  if (phoneDay.count >= OTP_SENDS_PER_PHONE_PER_DAY) {
    throw new AuthError('RATE_LIMITED', {
      scope: 'phone_day',
      retryAt: (phoneDay.first ?? now) + DAY_MS,
    });
  }

  const ipHour = countSends(h, 'ip_hash', ipHash, now - HOUR_MS);
  if (ipHour.count >= OTP_SENDS_PER_IP_PER_HOUR) {
    throw new AuthError('RATE_LIMITED', {
      scope: 'ip_hour',
      retryAt: (ipHour.first ?? now) + HOUR_MS,
    });
  }
}

function countSends(
  h: DbHandle,
  column: 'phone_e164' | 'ip_hash',
  value: string,
  after: number,
): { count: number; first: number | null } {
  const row = h.sqlite
    .prepare(
      `SELECT COUNT(*) AS n, MIN(sent_at) AS first
         FROM otp_codes
        WHERE ${column} = ? AND sent_at > ?`,
    )
    .get(value, after) as { n: number; first: number | null };
  return { count: row.n, first: row.first };
}

/** Inserts a new user plus the profile stub required by onboarding (WP1.2). */
function createUserWithProfile(
  h: DbHandle,
  phoneE164: string,
  now: number,
  userId: string,
): string {
  h.sqlite
    .prepare(
      `INSERT INTO users
        (id, phone_e164, role, status, is_mock, adult_confirmed_at, created_at, deleted_at)
       VALUES (?, ?, 'user', 'active', 0, ?, ?, NULL)`,
    )
    .run(userId, phoneE164, now, now);

  const insert = h.sqlite.prepare(
    `INSERT INTO profiles
      (user_id, display_name, handle, species, colour, budget_band, visibility, title_key, updated_at, created_at)
     VALUES (?, '新朋友', ?, 'pig', 'orig', 'any', 'anon', 'newbie', ?, ?)`,
  );

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      insert.run(userId, randomHandle(), now, now);
      return userId;
    } catch (error) {
      if (!isUniqueConstraint(error)) throw error;
    }
  }
  throw new Error('could not allocate a unique profile handle');
}

function randomHandle(): string {
  let suffix = '';
  for (let index = 0; index < HANDLE_RANDOM_CHARS; index += 1) {
    suffix += HANDLE_ALPHABET.charAt(randomInt(0, HANDLE_ALPHABET.length));
  }
  return `u${suffix}`;
}

function isUniqueConstraint(error: unknown): boolean {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT');
}
