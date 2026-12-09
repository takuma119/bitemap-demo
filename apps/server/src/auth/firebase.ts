/**
 * Firebase Phone Auth verification (`rules.md` §1). The client signs in with
 * Firebase and posts the resulting ID token; the server verifies it against
 * Google's JWKS, normalises the phone and then signs the phone in exactly like
 * `auth.verifyOtp`. WP: the bodies below are stubs for the implementation.
 */
import type { Clock } from '@bitemap/shared';
import type { JWTVerifyGetKey } from 'jose';

import type { DbHandle } from '../db';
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

/** Builds the verifier; defaults to Google's remote JWKS. */
export function createFirebaseVerifier(opts: {
  projectId: string;
  clock: Clock;
  keys?: JWTVerifyGetKey;
}): FirebasePhoneVerifier {
  void opts;
  throw new Error('not implemented');
}

/** Verifies a token and signs the phone in; the OTP flow's twin. */
export async function verifyFirebasePhone(
  deps: { h: DbHandle; clock: Clock; sessions: SessionStore; verifier: FirebasePhoneVerifier },
  input: { idToken: string; userAgent?: string | null },
): Promise<{ userId: string; isNew: boolean; token: string }> {
  void deps;
  void input;
  await Promise.resolve();
  throw new Error('not implemented');
}
