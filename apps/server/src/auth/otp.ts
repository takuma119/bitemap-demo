import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { SessionStore } from './session';
import type { SmsAdapter } from './sms';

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
  | 'SMS_FAILED';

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
}

export function requestOtp(
  deps: OtpDeps,
  input: { phone: string; ip: string },
): Promise<{ phoneE164: string; resendAt: number; expiresAt: number }> {
  void deps;
  void input;
  return Promise.reject(new Error('not implemented'));
}

export function verifyOtp(
  deps: OtpDeps,
  input: { phone: string; code: string; userAgent?: string | null },
): Promise<{ userId: string; isNew: boolean; token: string }> {
  void deps;
  void input;
  return Promise.reject(new Error('not implemented'));
}
