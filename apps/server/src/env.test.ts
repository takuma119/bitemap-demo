import { describe, expect, it } from 'vitest';

import { parseEnv } from './env';

const API_KEY = 'A'.repeat(20);

describe('parseEnv Firebase Phone Auth', () => {
  it('parses a project id and API key with the default auth domain', () => {
    const env = parseEnv({ FIREBASE_PROJECT_ID: 'bitemap-test', FIREBASE_API_KEY: API_KEY });

    expect(env.FIREBASE_PROJECT_ID).toBe('bitemap-test');
    expect(env.FIREBASE_API_KEY).toBe(API_KEY);
    expect(env.FIREBASE_AUTH_DOMAIN).toBe('bitemap-test.firebaseapp.com');
  });

  it('keeps an explicit auth domain', () => {
    const env = parseEnv({
      FIREBASE_PROJECT_ID: 'bitemap-test',
      FIREBASE_API_KEY: API_KEY,
      FIREBASE_AUTH_DOMAIN: 'auth.example.com',
    });

    expect(env.FIREBASE_AUTH_DOMAIN).toBe('auth.example.com');
  });

  it('rejects a project id without an API key and the reverse', () => {
    expect(() => parseEnv({ FIREBASE_PROJECT_ID: 'bitemap-test' })).toThrow(
      /FIREBASE_PROJECT_ID and FIREBASE_API_KEY/,
    );
    expect(() => parseEnv({ FIREBASE_API_KEY: API_KEY })).toThrow(
      /FIREBASE_PROJECT_ID and FIREBASE_API_KEY/,
    );
  });

  it('rejects a malformed project id', () => {
    for (const projectId of ['abc', 'BitMap-Test', '1bitemap', 'bitemap_test', 'bitemap-']) {
      expect(() => parseEnv({ FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: API_KEY })).toThrow(
        /FIREBASE_PROJECT_ID/,
      );
    }
  });

  it('rejects a malformed API key', () => {
    for (const apiKey of ['short', 'has spaces in it and is long', 'x'.repeat(101)]) {
      expect(() =>
        parseEnv({ FIREBASE_PROJECT_ID: 'bitemap-test', FIREBASE_API_KEY: apiKey }),
      ).toThrow(/FIREBASE_API_KEY/);
    }
  });

  it('leaves Firebase unset (the dev OTP flow) when the variables are empty or absent', () => {
    const env = parseEnv({
      FIREBASE_PROJECT_ID: '',
      FIREBASE_API_KEY: '',
      FIREBASE_AUTH_DOMAIN: '',
    });

    expect(env.FIREBASE_PROJECT_ID).toBeNull();
    expect(env.FIREBASE_API_KEY).toBeNull();
    expect(env.FIREBASE_AUTH_DOMAIN).toBeNull();
  });
});
