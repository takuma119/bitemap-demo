import { normalizeHours } from '@bitemap/shared';
import type { HoursInterval, WeeklyHours } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  formatRow,
  formatSpan,
  hoursSummary,
  hoursToRows,
  rowsToHours,
  type HoursRow,
} from './hoursRows';

/** Weekly fixtures covering past midnight, all day, split and closed days. */
const FIXTURES: ReadonlyArray<{ name: string; hours: WeeklyHours }> = [
  {
    name: 'one late-night day past midnight',
    hours: [{ weekday: 4, openMin: 18 * 60, closeMin: 26 * 60 }],
  },
  {
    name: 'an all-day week (0–1440)',
    hours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      openMin: 0,
      closeMin: 1440,
    })),
  },
  {
    name: 'a split day',
    hours: [
      { weekday: 0, openMin: 11 * 60, closeMin: 14 * 60 },
      { weekday: 0, openMin: 17 * 60, closeMin: 21 * 60 },
      { weekday: 1, openMin: 10 * 60, closeMin: 20 * 60 },
    ],
  },
  {
    name: 'closed days around weekday hours',
    hours: [0, 1, 2, 3, 4].map((weekday) => ({
      weekday,
      openMin: 11 * 60,
      closeMin: 21 * 60,
    })),
  },
  {
    name: 'a normal week with a late Friday',
    hours: [
      { weekday: 0, openMin: 11 * 60, closeMin: 21 * 60 },
      { weekday: 1, openMin: 11 * 60, closeMin: 21 * 60 },
      { weekday: 2, openMin: 11 * 60, closeMin: 21 * 60 },
      { weekday: 3, openMin: 11 * 60, closeMin: 21 * 60 },
      { weekday: 4, openMin: 11 * 60, closeMin: 25 * 60 },
      { weekday: 5, openMin: 12 * 60, closeMin: 24 * 60 },
    ],
  },
];

describe('hoursToRows / rowsToHours', () => {
  it('round-trips every fixture through normalizeHours', () => {
    for (const fixture of FIXTURES) {
      expect(rowsToHours(hoursToRows(fixture.hours)), fixture.name).toEqual(
        normalizeHours(fixture.hours as readonly HoursInterval[]),
      );
    }
  });

  it('round-trips null to null, and [] to null (all-rest rows)', () => {
    expect(rowsToHours(hoursToRows(null))).toBeNull();
    expect(rowsToHours(hoursToRows([]))).toBeNull();
  });

  it('is idempotent: normalizing twice changes nothing', () => {
    for (const fixture of FIXTURES) {
      const once = rowsToHours(hoursToRows(fixture.hours));
      expect(rowsToHours(hoursToRows(once)), fixture.name).toEqual(once);
    }
  });

  it('keeps a past-midnight close on its own weekday row', () => {
    const rows = hoursToRows([{ weekday: 4, openMin: 18 * 60, closeMin: 26 * 60 }]);
    expect(rows[4]).toEqual({ closed: false, spans: [{ openMin: 1080, closeMin: 1560 }] });
    expect(rows[0]?.closed).toBe(true);
  });

  it('keeps two spans a day in opening order', () => {
    const rows = hoursToRows([
      { weekday: 0, openMin: 17 * 60, closeMin: 21 * 60 },
      { weekday: 0, openMin: 11 * 60, closeMin: 14 * 60 },
    ]);
    expect(rows[0]?.spans.map((span) => span.openMin)).toEqual([660, 1020]);
  });
});

describe('formatters', () => {
  it('shows a close after midnight as 隔天', () => {
    expect(formatSpan({ openMin: 22 * 60, closeMin: 25 * 60 })).toBe('22:00–隔天 01:00');
    expect(formatSpan({ openMin: 11 * 60, closeMin: 21 * 60 })).toBe('11:00–21:00');
    expect(formatSpan({ openMin: 0, closeMin: 1440 })).toBe('00:00–24:00');
  });

  it('formats a split day and an all-rest day', () => {
    const open: HoursRow = {
      closed: false,
      spans: [
        { openMin: 11 * 60, closeMin: 14 * 60 },
        { openMin: 17 * 60, closeMin: 21 * 60 },
      ],
    };
    expect(formatRow(open)).toBe('11:00–14:00、17:00–21:00');
    expect(formatRow({ closed: true, spans: [] })).toBe('休息');
  });

  it('summarises a week by consecutive identical days', () => {
    const weekdays: WeeklyHours = [0, 1, 2, 3, 4].map((weekday) => ({
      weekday,
      openMin: 11 * 60,
      closeMin: 21 * 60,
    }));
    expect(hoursSummary(weekdays)).toBe('一–五 11:00–21:00 · 六–日 休息');
    expect(hoursSummary(null)).toBe('不確定');
    expect(hoursSummary([])).toBe('休息');
  });

  it('summarises a same-every-day week with 每天', () => {
    const everyDay: WeeklyHours = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      openMin: 11 * 60,
      closeMin: 20 * 60,
    }));
    expect(hoursSummary(everyDay)).toBe('每天 11:00–20:00');
  });
});
