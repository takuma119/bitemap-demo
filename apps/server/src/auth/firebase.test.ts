import { createFakeClock } from '@bitemap/shared';
import {
  SignJWT,
  createLocalJWKSet,
  errors,
  exportJWK,
  exportSPKI,
  generateKeyPair,
  importJWK,
  type JWK,
  type JWTVerifyGetKey,
} from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';

import { createFirebaseVerifier } from './firebase';
import { AuthError, type AuthErrorCode } from './otp';

const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1_000;
const PROJECT_ID = 'bitemap-test';
const KID = 'test-kid';
const SUB = 'a'.repeat(28);

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let keys: KeyPair;
let otherKeys: KeyPair;
let privateJwk: JWK;
let publicSpki: string;
let localJwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  keys = await generateKeyPair('RS256', { extractable: true });
  otherKeys = await generateKeyPair('RS256', { extractable: true });
  privateJwk = await exportJWK(keys.privateKey);
  publicSpki = await exportSPKI(keys.publicKey);
  const publicJwk: JWK = {
    ...(await exportJWK(keys.publicKey)),
    kid: KID,
    alg: 'RS256',
    use: 'sig',
  };
  localJwks = createLocalJWKSet({ keys: [publicJwk] });
});

/** The one valid claim set; every bad token changes exactly one property. */
function validClaims(): Record<string, unknown> {
  return {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: SUB,
    iat: NOW_S - 30,
    auth_time: NOW_S - 30,
    exp: NOW_S + 3_600,
    phone_number: '+886912345678',
    firebase: {
      sign_in_provider: 'phone',
      identities: { phone: ['+886912345678'] },
    },
  };
}

function changed(mutate: (claims: Record<string, unknown>) => void): Record<string, unknown> {
  const claims = validClaims();
  mutate(claims);
  return claims;
}

function firebaseClaim(claims: Record<string, unknown>): Record<string, unknown> {
  return claims.firebase as Record<string, unknown>;
}

interface SignOverrides {
  kid?: string | null;
  key?: KeyPair['privateKey'];
}

async function signToken(
  claims: Record<string, unknown>,
  overrides: SignOverrides = {},
): Promise<string> {
  const header: { alg: string; kid?: string } = { alg: 'RS256' };
  if (overrides.kid !== null) header.kid = overrides.kid ?? KID;
  return new SignJWT(claims).setProtectedHeader(header).sign(overrides.key ?? keys.privateKey);
}

/** Signs with the same RSA key material but a different `alg` header. */
async function signWithAlgorithm(
  claims: Record<string, unknown>,
  alg: 'RS512' | 'PS256',
): Promise<string> {
  const key = await importJWK({ ...privateJwk, alg }, alg);
  return new SignJWT(claims).setProtectedHeader({ alg, kid: KID }).sign(key);
}

function verifier(customKeys?: JWTVerifyGetKey) {
  return createFirebaseVerifier({
    projectId: PROJECT_ID,
    clock: createFakeClock(NOW),
    keys: customKeys ?? localJwks,
  });
}

async function expectReject(
  token: string,
  code: AuthErrorCode = 'FIREBASE_TOKEN_INVALID',
  customKeys?: JWTVerifyGetKey,
): Promise<void> {
  let caught: unknown;
  try {
    await verifier(customKeys).verify(token);
  } catch (error) {
    caught = error;
  }
  expect(caught, 'token should reject').toBeInstanceOf(AuthError);
  expect((caught as AuthError).code).toBe(code);
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('createFirebaseVerifier', () => {
  it('accepts a valid phone token and reports the uid and phone', async () => {
    const identity = await verifier().verify(await signToken(validClaims()));

    expect(identity).toEqual({ uid: SUB, phoneE164: '+886912345678' });
  });

  it('accepts an expiration one second away and a four-minute-old sign-in', async () => {
    const soon = await signToken(changed((claims) => (claims.exp = NOW_S + 1)));
    const older = await signToken(changed((claims) => (claims.auth_time = NOW_S - 4 * 60)));

    await expect(verifier().verify(soon)).resolves.toEqual({
      uid: SUB,
      phoneE164: '+886912345678',
    });
    await expect(verifier().verify(older)).resolves.toEqual({
      uid: SUB,
      phoneE164: '+886912345678',
    });
  });

  it('rejects a wrong audience', async () => {
    await expectReject(await signToken(changed((claims) => (claims.aud = 'other-project'))));
  });

  it('rejects a wrong issuer for another project or a Google account token', async () => {
    await expectReject(
      await signToken(
        changed((claims) => (claims.iss = 'https://securetoken.google.com/other-project')),
      ),
    );
    await expectReject(
      await signToken(changed((claims) => (claims.iss = 'https://accounts.google.com'))),
    );
  });

  it('rejects an expired token', async () => {
    await expectReject(await signToken(changed((claims) => (claims.exp = NOW_S - 60))));
  });

  it('rejects an issued-at time in the future', async () => {
    await expectReject(await signToken(changed((claims) => (claims.iat = NOW_S + 60))));
  });

  it('rejects an authentication time in the future', async () => {
    await expectReject(await signToken(changed((claims) => (claims.auth_time = NOW_S + 60))));
  });

  it('rejects an authentication older than the maximum age plus tolerance', async () => {
    await expectReject(await signToken(changed((claims) => (claims.auth_time = NOW_S - 6 * 60))));
  });

  it('rejects missing exp, iat, auth_time and sub claims', async () => {
    for (const claim of ['exp', 'iat', 'auth_time', 'sub']) {
      const token = await signToken(changed((claims) => delete claims[claim]));
      await expectReject(token);
    }
  });

  it('rejects an empty subject and a subject over 128 characters', async () => {
    await expectReject(await signToken(changed((claims) => (claims.sub = ''))));
    await expectReject(await signToken(changed((claims) => (claims.sub = 'a'.repeat(129)))));
  });

  it('rejects non-phone sign-in providers', async () => {
    for (const provider of ['password', 'anonymous', 'google.com']) {
      const token = await signToken(
        changed((claims) => {
          firebaseClaim(claims).sign_in_provider = provider;
        }),
      );
      await expectReject(token);
    }
  });

  it('rejects a token without the firebase claim', async () => {
    await expectReject(await signToken(changed((claims) => delete claims.firebase)));
  });

  it('rejects a token without a phone number', async () => {
    await expectReject(await signToken(changed((claims) => delete claims.phone_number)));
  });

  it('rejects a non-Taiwan phone with INVALID_PHONE', async () => {
    const token = await signToken(
      changed((claims) => {
        claims.phone_number = '+14155550100';
        firebaseClaim(claims).identities = { phone: ['+14155550100'] };
      }),
    );

    await expectReject(token, 'INVALID_PHONE');
  });

  it('rejects a token signed by a second key under the same kid', async () => {
    await expectReject(await signToken(validClaims(), { key: otherKeys.privateKey }));
  });

  it('rejects a token whose payload was swapped under a valid signature', async () => {
    const first = await signToken(validClaims());
    const other = await signToken(changed((claims) => (claims.sub = 'b'.repeat(28))));
    const firstParts = first.split('.');
    const otherParts = other.split('.');

    const swapped = `${firstParts[0] ?? ''}.${otherParts[1] ?? ''}.${firstParts[2] ?? ''}`;
    await expectReject(swapped);
  });

  it('rejects an unknown kid', async () => {
    await expectReject(await signToken(validClaims(), { kid: 'unknown-kid' }));
  });

  it('rejects a header without a kid', async () => {
    await expectReject(await signToken(validClaims(), { kid: null }));
  });

  it('rejects an HS256 token whose secret is the public key', async () => {
    const token = await new SignJWT(validClaims())
      .setProtectedHeader({ alg: 'HS256', kid: KID })
      .sign(new TextEncoder().encode(publicSpki));

    await expectReject(token);
  });

  it('rejects an unsigned alg:none token', async () => {
    const token = `${base64urlJson({ alg: 'none', kid: KID })}.${base64urlJson(validClaims())}.`;

    await expectReject(token);
  });

  it('rejects the same key with an RS512 or PS256 header', async () => {
    await expectReject(await signWithAlgorithm(validClaims(), 'RS512'));
    await expectReject(await signWithAlgorithm(validClaims(), 'PS256'));
  });

  it('rejects garbage tokens', async () => {
    for (const token of ['', 'a.b.c', 'not-a-jwt']) {
      await expectReject(token);
    }
  });

  it('reports a failing key getter as FIREBASE_UNAVAILABLE', async () => {
    const networkDown: JWTVerifyGetKey = () => Promise.reject(new Error('network down'));
    const timedOut: JWTVerifyGetKey = () => Promise.reject(new errors.JWKSTimeout());
    const token = await signToken(validClaims());

    await expectReject(token, 'FIREBASE_UNAVAILABLE', networkDown);
    await expectReject(token, 'FIREBASE_UNAVAILABLE', timedOut);
  });
});
