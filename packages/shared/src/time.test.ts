import { describe, expect, it } from 'vitest';

import {
  addDays,
  formatHHMM,
  isNight,
  parseHHMM,
  taipeiDay,
  taipeiDayStart,
  taipeiMinute,
  taipeiTimeAt,
  taipeiWeekday,
} from './time';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** Taipei has been UTC+8 without DST since 1980. */
const TAIPEI_OFFSET_MS = 8 * HOUR_MS;
const RANGE_START = Date.UTC(2000, 0, 1);
const RANGE_END = Date.UTC(2100, 0, 1);
const EPOCH_DAY_START = RANGE_START / DAY_MS;
const EPOCH_DAY_END = RANGE_END / DAY_MS;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

function pad4(n: number): string {
  return n.toString().padStart(4, '0');
}

/**
 * Independent reference: for t >= 1980, reading t + 8h with getUTC* is exactly
 * the Taipei wall clock (UTC+8, no DST).
 */
function oracleClock(t: number): Date {
  return new Date(t + TAIPEI_OFFSET_MS);
}

function oracleDay(t: number): string {
  const d = oracleClock(t);
  return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function oracleMinute(t: number): number {
  const d = oracleClock(t);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function oracleWeekday(t: number): number {
  return (oracleClock(t).getUTCDay() + 6) % 7;
}

function oracleDayStart(t: number): number {
  return t - ((t + TAIPEI_OFFSET_MS) % DAY_MS);
}

function dayParts(day: string): { y: number; mo: number; da: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (m === null) throw new Error(`bad day key: ${day}`);
  return { y: Number(m[1]), mo: Number(m[2]), da: Number(m[3]) };
}

/** Epoch ms of `day` at `minute`, built from Date.UTC as an independent oracle. */
function oracleTimeAt(day: string, minute: number): number {
  const { y, mo, da } = dayParts(day);
  return Date.UTC(y, mo - 1, da) - TAIPEI_OFFSET_MS + minute * MINUTE_MS;
}

function dayFromEpochDay(n: number): string {
  const d = new Date(n * DAY_MS);
  return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function randomEpochDay(rand: () => number): number {
  return EPOCH_DAY_START + Math.floor(rand() * (EPOCH_DAY_END - EPOCH_DAY_START));
}

function randomDay(rand: () => number): string {
  return dayFromEpochDay(randomEpochDay(rand));
}

function randomInstant(rand: () => number): number {
  return RANGE_START + Math.floor(rand() * (RANGE_END - RANGE_START));
}

describe('Taipei time', () => {
  it('matches the UTC+8 oracle on a 20000-instant sweep', () => {
    const seed = 0x1a2b3c4d;
    const rand = mulberry32(seed);
    for (let i = 0; i < 20_000; i += 1) {
      const t = randomInstant(rand);
      const minute = oracleMinute(t);
      const msg = `seed=${seed} i=${i} t=${t}`;
      expect(taipeiDay(t), msg).toBe(oracleDay(t));
      expect(taipeiMinute(t), msg).toBe(minute);
      expect(taipeiWeekday(t), msg).toBe(oracleWeekday(t));
      expect(taipeiDayStart(t), msg).toBe(oracleDayStart(t));
      expect(isNight(t), msg).toBe(minute >= 23 * 60 || minute < 7 * 60);
    }
  });

  it('is independent of the host time zone', () => {
    const original = process.env.TZ;
    const zones = [
      'UTC',
      'America/Los_Angeles',
      'Asia/Kolkata',
      'Pacific/Chatham',
      'Europe/London',
    ];
    try {
      for (const zone of zones) {
        process.env.TZ = zone;
        const seed = 0x5eed0000 ^ zone.length;
        const rand = mulberry32(seed);
        for (let i = 0; i < 2_000; i += 1) {
          const t = randomInstant(rand);
          const msg = `zone=${zone} seed=${seed} i=${i} t=${t}`;
          expect(taipeiDay(t), msg).toBe(oracleDay(t));
          expect(taipeiMinute(t), msg).toBe(oracleMinute(t));
          expect(taipeiWeekday(t), msg).toBe(oracleWeekday(t));
          expect(taipeiDayStart(t), msg).toBe(oracleDayStart(t));
          expect(isNight(t), msg).toBe(oracleMinute(t) >= 23 * 60 || oracleMinute(t) < 7 * 60);
        }
      }
    } finally {
      if (original === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = original;
      }
    }
  });

  it('starts every Taipei day at 16:00 UTC of the previous UTC date', () => {
    const seed = 0x0d0b0a09;
    const rand = mulberry32(seed);
    for (let i = 0; i < 200; i += 1) {
      const day = randomDay(rand);
      const t = taipeiTimeAt(day, Math.floor(rand() * 1440));
      const s = taipeiDayStart(t);
      const msg = `seed=${seed} i=${i} day=${day}`;
      expect(taipeiDay(s), msg).toBe(day);
      expect(taipeiDay(s - 1), msg).toBe(addDays(day, -1));
      expect(taipeiMinute(s), msg).toBe(0);
      expect(taipeiMinute(s - 1), msg).toBe(1439);
      expect(s, msg).toBe(oracleTimeAt(day, 0));
      const utc = new Date(s);
      expect(utc.getUTCHours(), msg).toBe(16);
      expect(utc.getUTCMinutes(), msg).toBe(0);
      expect(utc.getUTCSeconds(), msg).toBe(0);
      expect(utc.getUTCMilliseconds(), msg).toBe(0);
    }
  });

  it('treats [23:00, 07:00) as night, checked to the millisecond', () => {
    const seed = 0x0f1e2d3c;
    const rand = mulberry32(seed);
    for (let i = 0; i < 200; i += 1) {
      const day = randomDay(rand);
      const msg = `seed=${seed} i=${i} day=${day}`;
      const at23 = taipeiTimeAt(day, 23 * 60);
      expect(isNight(at23 - 1), msg).toBe(false);
      expect(isNight(at23), msg).toBe(true);
      const at07 = taipeiTimeAt(day, 7 * 60);
      expect(isNight(at07 - 1), msg).toBe(true);
      expect(isNight(at07), msg).toBe(false);
      expect(isNight(taipeiTimeAt(day, 0)), msg).toBe(true);
      expect(isNight(taipeiTimeAt(day, 12 * 60)), msg).toBe(false);
    }
  });

  it('round-trips taipeiTimeAt over 5000 random day/minute pairs', () => {
    const seed = 0x2468ace0;
    const rand = mulberry32(seed);
    for (let i = 0; i < 5_000; i += 1) {
      const day = randomDay(rand);
      const minute = Math.floor(rand() * 1440);
      const t = taipeiTimeAt(day, minute);
      const msg = `seed=${seed} i=${i} day=${day} minute=${minute}`;
      expect(taipeiDay(t), msg).toBe(day);
      expect(taipeiMinute(t), msg).toBe(minute);
      expect(t, msg).toBe(oracleTimeAt(day, minute));
    }
  });

  it('adds calendar days, including month ends, year ends and leap days', () => {
    const seed = 0x13579bdf;
    const rand = mulberry32(seed);
    for (let i = 0; i < 2_000; i += 1) {
      const day = randomDay(rand);
      const n = Math.floor(rand() * 1601) - 800;
      const msg = `seed=${seed} i=${i} day=${day} n=${n}`;
      const got = addDays(day, n);
      expect(got, msg).toBe(taipeiDay(taipeiTimeAt(day, 720) + n * DAY_MS));
      expect(addDays(got, -n), msg).toBe(day);
    }
  });

  it('formats minutes as HH:MM and wraps past-midnight values', () => {
    for (let m = 0; m <= 1440; m += 1) {
      const got = formatHHMM(m);
      expect(got, `m=${m}`).toMatch(/^\d\d:\d\d$/);
      expect(got, `m=${m}`).toBe(`${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`);
    }
    for (let m = 1441; m <= 2879; m += 1) {
      expect(formatHHMM(m), `m=${m}`).toBe(formatHHMM(m - 1440));
    }
  });

  it('parses HH:MM back and rejects malformed input', () => {
    expect(parseHHMM('00:00')).toBe(0);
    expect(parseHHMM('24:00')).toBe(1440);
    for (let m = 0; m <= 1440; m += 1) {
      expect(parseHHMM(formatHHMM(m)), `m=${m}`).toBe(m);
    }
    for (const bad of ['24:01', '7:00', '12:60', '', 'ab:cd']) {
      expect(() => parseHHMM(bad), `bad=${JSON.stringify(bad)}`).toThrow();
    }
  });
});
