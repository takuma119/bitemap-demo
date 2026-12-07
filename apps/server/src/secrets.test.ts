import { describe, expect, it } from 'vitest';

import { parseEnv } from './env';
import { DEV_APP_SECRET, deriveAppKeys, deriveKey } from './secrets';

describe('app secrets', () => {
  it('derives the same key for the same secret and purpose', () => {
    expect(deriveKey('secret-0123456789abcdef0123456789', 'alias')).toEqual(
      deriveKey('secret-0123456789abcdef0123456789', 'alias'),
    );
  });

  it('derives a different key per purpose and per secret', () => {
    const keys = deriveAppKeys(DEV_APP_SECRET);
    const names = ['alias', 'ghost', 'jitter', 'friendQr', 'mealRef', 'roulette'] as const;
    const hexes = names.map((name) => keys[name].toString('hex'));
    expect(new Set(hexes).size).toBe(names.length);
    for (const hex of hexes) expect(hex).toHaveLength(64);

    const other = deriveAppKeys(`${DEV_APP_SECRET}x`);
    expect(other.alias.equals(keys.alias)).toBe(false);
  });

  it('requires APP_SECRET in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production', OTP_PEPPER: 'x'.repeat(32) })).toThrow(
      /APP_SECRET/,
    );
    expect(
      parseEnv({
        NODE_ENV: 'production',
        OTP_PEPPER: 'x'.repeat(32),
        APP_SECRET: 'y'.repeat(32),
      }).APP_SECRET,
    ).toBe('y'.repeat(32));
  });

  it('rejects a short APP_SECRET', () => {
    expect(() => parseEnv({ APP_SECRET: 'too-short' })).toThrow();
  });

  it('falls back to the dev secret outside production', () => {
    expect(parseEnv({ NODE_ENV: 'test' }).APP_SECRET).toBe(DEV_APP_SECRET);
  });
});
