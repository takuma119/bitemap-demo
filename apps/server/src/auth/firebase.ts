/**
 * Firebase Phone Auth verification (`rules.md` §1). The client signs in with
 * Firebase and posts the resulting ID token; the server verifies it against
 * Google's JWKS, normalises the phone and then signs the phone in exactly like
 * `auth.verifyOtp`.
 */
import {
  FIREBASE_CLOCK_TOLERANCE_S,
  FIREBASE_MAX_AUTH_AGE_MS,
  normalizePhone,
  type Clock,
} from '@bitemap/shared';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import { AuthError, signInVerifiedPhoneInTx, type VerifyOutcome } from './otp';
import type { SessionStore } from './session';

/** Google's public keys for Firebase ID tokens. */
export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/** Hosts Firebase Phone Auth needs in the CSP (wired in a later WP). */
export const FIREBASE_CSP_SOURCES = {
  script: ['https://www.google.com/recaptcha/', 'https://www.gstatic.com/recaptcha/'],
  frame: ['https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/'],
  connect: [
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://www.google.com/recaptcha/',
  ],
} as const;

/** The phone identity a verified Firebase ID token carries. */
export interface FirebasePhoneIdentity {
  uid: string;
  phoneE164: string;
}

/** Verifies a Firebase ID token; rejects with `AuthError`. */
export interface FirebasePhoneVerifier {
  verify(idToken: string): Promise<FirebasePhoneIdentity>;
}

/** Everything the auth router needs to expose Firebase Phone Auth. */
export interface FirebaseAuthConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  verifier: FirebasePhoneVerifier;
}

/** jose error codes that mean "this token is not acceptable", not "try later". */
const TOKEN_INVALID_ERROR_CODES: ReadonlySet<string> = new Set([
  'ERR_JWT_CLAIM_VALIDATION_FAILED',
  'ERR_JWT_EXPIRED',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JWS_INVALID',
  'ERR_JWT_INVALID',
  'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JOSE_NOT_SUPPORTED',
  'ERR_JWKS_NO_MATCHING_KEY',
]);

/** A jose failure becomes a token or a provider error; our own errors pass. */
function toAuthError(error: unknown): AuthError {
  if (error instanceof AuthError) return error;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && TOKEN_INVALID_ERROR_CODES.has(code)) {
    return new AuthError('FIREBASE_TOKEN_INVALID');
  }
  return new AuthError('FIREBASE_UNAVAILABLE');
}

/** True when `value` is a finite number no later than `now + tolerance`. */
function isAtMost(nowS: number, toleranceS: number, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value <= nowS + toleranceS;
}

/** Rejects anything the signed payload does not prove about the sign-in. */
function assertPhoneClaims(payload: JWTPayload, nowMs: number): { uid: string; phone: string } {
  const toleranceS = FIREBASE_CLOCK_TOLERANCE_S;
  const nowS = nowMs / 1_000;

  const iat = payload.iat;
  const authTime = payload.auth_time;
  if (!isAtMost(nowS, toleranceS, iat) || !isAtMost(nowS, toleranceS, authTime)) {
    throw new AuthError('FIREBASE_TOKEN_INVALID');
  }
  if (nowMs - authTime * 1_000 > FIREBASE_MAX_AUTH_AGE_MS + toleranceS * 1_000) {
    throw new AuthError('FIREBASE_TOKEN_INVALID');
  }

  const sub = payload.sub;
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 128) {
    throw new AuthError('FIREBASE_TOKEN_INVALID');
  }

  const firebase = payload.firebase as { sign_in_provider?: unknown } | undefined;
  if (typeof firebase !== 'object' || firebase === null || firebase.sign_in_provider !== 'phone') {
    throw new AuthError('FIREBASE_TOKEN_INVALID');
  }

  const phone = payload.phone_number;
  if (typeof phone !== 'string') throw new AuthError('FIREBASE_TOKEN_INVALID');

  return { uid: sub, phone };
}

/** Builds the verifier; defaults to Google's remote JWKS. */
export function createFirebaseVerifier(opts: {
  projectId: string;
  clock: Clock;
  keys?: JWTVerifyGetKey;
}): FirebasePhoneVerifier {
  const keys =
    opts.keys ??
    createRemoteJWKSet(new URL(FIREBASE_JWKS_URL), {
      timeoutDuration: 5_000,
    });
  const issuer = `https://securetoken.google.com/${opts.projectId}`;

  return {
    async verify(idToken: string): Promise<FirebasePhoneIdentity> {
      try {
        let header: ReturnType<typeof decodeProtectedHeader>;
        try {
          header = decodeProtectedHeader(idToken);
        } catch {
          // Not a JWT at all (empty, one part, three non-JSON parts): the
          // caller sent garbage, not a token that needs a retry later.
          throw new AuthError('FIREBASE_TOKEN_INVALID');
        }
        if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid === '') {
          throw new AuthError('FIREBASE_TOKEN_INVALID');
        }

        const nowMs = opts.clock.now();
        const { payload } = await jwtVerify(idToken, keys, {
          algorithms: ['RS256'],
          issuer,
          audience: opts.projectId,
          currentDate: new Date(nowMs),
          clockTolerance: FIREBASE_CLOCK_TOLERANCE_S,
          requiredClaims: ['exp', 'iat', 'auth_time', 'sub'],
        });

        const { uid, phone } = assertPhoneClaims(payload, nowMs);
        const phoneE164 = normalizePhone(phone);
        if (phoneE164 === null) throw new AuthError('INVALID_PHONE');
        return { uid, phoneE164 };
      } catch (error) {
        throw toAuthError(error);
      }
    },
  };
}

/** Verifies a token and signs the phone in; the OTP flow's twin. */
export async function verifyFirebasePhone(
  deps: { h: DbHandle; clock: Clock; sessions: SessionStore; verifier: FirebasePhoneVerifier },
  input: { idToken: string; userAgent?: string | null },
): Promise<{ userId: string; isNew: boolean; token: string }> {
  const identity = await deps.verifier.verify(input.idToken);

  const now = deps.clock.now();
  const ids = createRuntimeIds(deps.clock);
  const signIn = deps.h.sqlite.transaction((): VerifyOutcome =>
    signInVerifiedPhoneInTx(
      deps.h,
      deps.sessions,
      identity.phoneE164,
      now,
      () => ids.next(),
      input.userAgent ?? null,
    ),
  );

  const outcome = await Promise.resolve().then(signIn);
  if (!outcome.ok) throw outcome.error;
  return { userId: outcome.userId, isNew: outcome.isNew, token: outcome.token };
}
