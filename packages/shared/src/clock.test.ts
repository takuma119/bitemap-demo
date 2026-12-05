import { describe, expect, it } from 'vitest';

import { createFakeClock, fixedClock, systemClock } from './clock';

describe('Clock', () => {
  it('fixedClock always reads the same instant', () => {
    const instant = 1_234_567_890_123;
    const clock = fixedClock(instant);
    expect(clock.now()).toBe(instant);
    expect(clock.now()).toBe(instant);
    expect(clock.now()).toBe(instant);
  });

  it('fake clock advances and can be set', () => {
    const start = 1_700_000_000_000;
    const clock = createFakeClock(start);
    expect(clock.now()).toBe(start);
    clock.advance(5);
    expect(clock.now()).toBe(start + 5);
    clock.set(42);
    expect(clock.now()).toBe(42);
    clock.advance(0);
    expect(clock.now()).toBe(42);
  });

  it('refuses to run time backwards with advance', () => {
    const clock = createFakeClock(1_000);
    expect(clock.now()).toBe(1_000);
    expect(() => clock.advance(-1)).toThrow();
    expect(clock.now()).toBe(1_000);
    clock.set(500);
    expect(clock.now()).toBe(500);
  });

  it('systemClock reads the real wall clock', () => {
    const before = Date.now();
    const now = systemClock.now();
    const after = Date.now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(after);
  });
});
