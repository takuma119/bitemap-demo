import { describe, expect, it } from 'vitest';

import { dayKey, hhmm, latLng, normalizePhone } from './schemas';

describe('normalizePhone', () => {
  const cases: ReadonlyArray<readonly [string, string | null]> = [
    ['0912345678', '+886912345678'],
    ['912345678', '+886912345678'],
    ['+886912345678', '+886912345678'],
    ['0912 345 678', '+886912345678'],
    ['0912-345-678', '+886912345678'],
    ['+886 912 345 678', '+886912345678'],
    ['0223456789', null],
    ['091234567', null],
    ['+8869' + '1234567', null],
    ['0912abc678', null],
    ['', null],
  ];

  it.each(cases)('%j → %j', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });
});

describe('dayKey', () => {
  it('rejects impossible calendar dates', () => {
    expect(dayKey.safeParse('2026-02-30').success).toBe(false);
    expect(dayKey.safeParse('2026-13-01').success).toBe(false);
    expect(dayKey.safeParse('2026-2-03').success).toBe(false);
  });

  it('accepts real dates including leap day', () => {
    expect(dayKey.safeParse('2028-02-29').success).toBe(true);
    expect(dayKey.safeParse('2026-12-05').success).toBe(true);
  });
});

describe('hhmm', () => {
  it('accepts 00:00 through 24:00', () => {
    expect(hhmm.safeParse('00:00').success).toBe(true);
    expect(hhmm.safeParse('24:00').success).toBe(true);
    expect(hhmm.safeParse('23:59').success).toBe(true);
  });

  it('rejects out-of-range and unpadded values', () => {
    expect(hhmm.safeParse('24:01').success).toBe(false);
    expect(hhmm.safeParse('7:00').success).toBe(false);
    expect(hhmm.safeParse('12:60').success).toBe(false);
  });
});

describe('latLng', () => {
  it('accepts the limits and rejects a hair beyond each', () => {
    expect(latLng.safeParse({ lat: 90, lng: 0 }).success).toBe(true);
    expect(latLng.safeParse({ lat: 90 + 1e-9, lng: 0 }).success).toBe(false);
    expect(latLng.safeParse({ lat: -90, lng: 0 }).success).toBe(true);
    expect(latLng.safeParse({ lat: -90 - 1e-9, lng: 0 }).success).toBe(false);
    expect(latLng.safeParse({ lat: 0, lng: 180 }).success).toBe(true);
    expect(latLng.safeParse({ lat: 0, lng: 180 + 1e-9 }).success).toBe(false);
    expect(latLng.safeParse({ lat: 0, lng: -180 }).success).toBe(true);
    expect(latLng.safeParse({ lat: 0, lng: -180 - 1e-9 }).success).toBe(false);
  });
});
