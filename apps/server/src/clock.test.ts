import { describe, expect, it, vi } from 'vitest';

import { realClock, serverClock } from './clock';

const FIXED = 1_796_000_000_000;

describe('serverClock', () => {
  it('returns the real clock when FIXED_NOW_MS is unset', () => {
    expect(serverClock({ fixedNowMs: null, devAuth: false, nodeEnv: 'production' })).toBe(
      realClock,
    );
  });

  it('freezes time at FIXED_NOW_MS with DEV_AUTH outside production', () => {
    const clock = serverClock({ fixedNowMs: FIXED, devAuth: true, nodeEnv: 'test' });

    expect(clock.now()).toBe(FIXED);
    vi.spyOn(Date, 'now').mockReturnValue(FIXED + 60_000);
    try {
      expect(clock.now()).toBe(FIXED);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('refuses FIXED_NOW_MS in production with a clear error', () => {
    expect(() => serverClock({ fixedNowMs: FIXED, devAuth: true, nodeEnv: 'production' })).toThrow(
      /FIXED_NOW_MS.*production/,
    );
  });

  it('refuses FIXED_NOW_MS without DEV_AUTH rather than ignoring it', () => {
    expect(() =>
      serverClock({ fixedNowMs: FIXED, devAuth: false, nodeEnv: 'development' }),
    ).toThrow(/DEV_AUTH/);
  });
});
