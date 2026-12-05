import { describe, expect, it } from 'vitest';

import { fixedClock } from './clock';
import { createIdFactory, mulberry32 } from './ids';

const START_MS = Date.parse('2026-12-01T12:00:00+08:00');

describe('mulberry32', () => {
  it('is deterministic and returns numbers in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let index = 0; index < 100; index += 1) {
      const value = a();
      expect(value).toBe(b());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect([a(), a(), a()]).not.toEqual([b(), b(), b()]);
  });
});

describe('createIdFactory', () => {
  it('sets the version nibble to 7 and the variant bits to 10', () => {
    const ids = createIdFactory(fixedClock(START_MS), mulberry32(7));
    for (let index = 0; index < 50; index += 1) {
      const id = ids.next();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(id[14]).toBe('7');
      expect('89ab').toContain(id[19]);
    }
  });

  it('encodes the clock time in the first 48 bits', () => {
    const clock = fixedClock(START_MS);
    const id = createIdFactory(clock, mulberry32(1)).next();
    const timestamp = BigInt(`0x${id.slice(0, 8)}${id.slice(9, 13)}`);
    expect(Number(timestamp)).toBe(START_MS);
  });

  it('is strictly increasing for increasing time', () => {
    let now = START_MS;
    const clock = { now: () => now };
    const ids = createIdFactory(clock, mulberry32(3));
    let previous = '';
    for (let index = 0; index < 200; index += 1) {
      now += index % 7 === 0 ? 1 : 0;
      const id = ids.next();
      expect(id > previous).toBe(true);
      previous = id;
    }
  });

  it('stays increasing when many ids share one millisecond', () => {
    const ids = createIdFactory(fixedClock(START_MS), mulberry32(9));
    const generated = Array.from({ length: 1_000 }, () => ids.next());
    for (let index = 1; index < generated.length; index += 1) {
      expect(generated[index]! > generated[index - 1]!).toBe(true);
      expect(new Set(generated).size).toBe(generated.length);
    }
  });

  it('gives identical sequences for the same seed', () => {
    const first = createIdFactory(fixedClock(START_MS), mulberry32(123));
    const second = createIdFactory(fixedClock(START_MS), mulberry32(123));
    const a = Array.from({ length: 20 }, () => first.next());
    const b = Array.from({ length: 20 }, () => second.next());
    expect(a).toEqual(b);
  });
});
