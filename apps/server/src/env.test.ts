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

describe('parseEnv OAuth (LINE / Google)', () => {
  const LINE_ID = '2000000000';
  const LINE_SECRET = 'line-channel-secret';
  const GOOGLE_ID = 'google-client-id.apps.googleusercontent.com';
  const GOOGLE_SECRET = 'google-client-secret';

  it('parses both providers and strips trailing slashes from the public origin', () => {
    const env = parseEnv({
      PUBLIC_ORIGIN: 'https://bitemap.example///',
      LINE_CHANNEL_ID: LINE_ID,
      LINE_CHANNEL_SECRET: LINE_SECRET,
      GOOGLE_CLIENT_ID: GOOGLE_ID,
      GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
    });

    expect(env.PUBLIC_ORIGIN).toBe('https://bitemap.example');
    expect(env.LINE_CHANNEL_ID).toBe(LINE_ID);
    expect(env.LINE_CHANNEL_SECRET).toBe(LINE_SECRET);
    expect(env.GOOGLE_CLIENT_ID).toBe(GOOGLE_ID);
    expect(env.GOOGLE_CLIENT_SECRET).toBe(GOOGLE_SECRET);
  });

  it('accepts an http origin and a non-default port', () => {
    const env = parseEnv({ PUBLIC_ORIGIN: 'http://127.0.0.1:5181' });

    expect(env.PUBLIC_ORIGIN).toBe('http://127.0.0.1:5181');
  });

  it('rejects a non-http(s) origin or one carrying a path', () => {
    for (const origin of [
      'bitemap.example',
      'ftp://bitemap.example',
      'https://bitemap.example/app',
      'https://bitemap.example/?a=1',
      'https://user:pass@bitemap.example',
      'javascript:alert(1)',
    ]) {
      expect(() => parseEnv({ PUBLIC_ORIGIN: origin }), origin).toThrow(/PUBLIC_ORIGIN/);
    }
  });

  it('rejects a half-configured provider pair', () => {
    expect(() => parseEnv({ LINE_CHANNEL_ID: LINE_ID })).toThrow(
      /LINE_CHANNEL_ID and LINE_CHANNEL_SECRET/,
    );
    expect(() => parseEnv({ LINE_CHANNEL_SECRET: LINE_SECRET })).toThrow(
      /LINE_CHANNEL_ID and LINE_CHANNEL_SECRET/,
    );
    expect(() => parseEnv({ GOOGLE_CLIENT_ID: GOOGLE_ID })).toThrow(
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    );
    expect(() => parseEnv({ GOOGLE_CLIENT_SECRET: GOOGLE_SECRET })).toThrow(
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    );
  });

  it('requires PUBLIC_ORIGIN in production when OAuth is configured', () => {
    const production = {
      NODE_ENV: 'production',
      OTP_PEPPER: 'x'.repeat(32),
      APP_SECRET: 'y'.repeat(32),
    };

    expect(() =>
      parseEnv({
        ...production,
        LINE_CHANNEL_ID: LINE_ID,
        LINE_CHANNEL_SECRET: LINE_SECRET,
      }),
    ).toThrow(/PUBLIC_ORIGIN/);
    expect(() =>
      parseEnv({
        ...production,
        GOOGLE_CLIENT_ID: GOOGLE_ID,
        GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
      }),
    ).toThrow(/PUBLIC_ORIGIN/);

    const env = parseEnv({
      ...production,
      PUBLIC_ORIGIN: 'https://bitemap.example',
      LINE_CHANNEL_ID: LINE_ID,
      LINE_CHANNEL_SECRET: LINE_SECRET,
    });
    expect(env.PUBLIC_ORIGIN).toBe('https://bitemap.example');
  });

  it('does not need PUBLIC_ORIGIN in production when OAuth is off', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      OTP_PEPPER: 'x'.repeat(32),
      APP_SECRET: 'y'.repeat(32),
    });

    expect(env.PUBLIC_ORIGIN).toBeNull();
    expect(env.LINE_CHANNEL_ID).toBeNull();
    expect(env.GOOGLE_CLIENT_ID).toBeNull();
  });

  it('leaves OAuth unset when the variables are empty or absent', () => {
    const env = parseEnv({
      PUBLIC_ORIGIN: '',
      LINE_CHANNEL_ID: '',
      LINE_CHANNEL_SECRET: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
    });

    expect(env.PUBLIC_ORIGIN).toBeNull();
    expect(env.LINE_CHANNEL_ID).toBeNull();
    expect(env.LINE_CHANNEL_SECRET).toBeNull();
    expect(env.GOOGLE_CLIENT_ID).toBeNull();
    expect(env.GOOGLE_CLIENT_SECRET).toBeNull();
  });
});
