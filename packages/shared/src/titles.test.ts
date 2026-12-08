import { describe, expect, it } from 'vitest';

import { TITLES, type CuisineKey } from './catalogs';
import {
  TITLE_BREAKFAST_END_MIN,
  TITLE_BREAKFAST_MIN_STAMPS,
  TITLE_BREAKFAST_START_MIN,
  TITLE_CUISINE_MIN_STAMPS,
  TITLE_LATE_NIGHT_END_MIN,
  TITLE_LATE_NIGHT_MIN_STAMPS,
  TITLE_LATE_NIGHT_START_MIN,
  TITLE_NIGHT_MARKET_MIN_STAMPS,
  TITLE_REGULAR_MIN_STAMPS,
  TITLE_WINDOW_DAYS,
} from './constants';
import { addDays, taipeiTimeAt } from './time';
import { computeTitle, type TitleStamp } from './titles';

const TODAY = '2026-12-08';
const NOW = taipeiTimeAt(TODAY, 12 * 60);

const NON_BREAKFAST_CUISINES: readonly CuisineKey[] = [
  'ramen',
  'noodles',
  'dessert',
  'coffee',
  'bento',
  'snack',
  'drink',
  'curry',
];

function makeStamp(
  overrides: Partial<TitleStamp> & { day?: string; minute?: number } = {},
): TitleStamp {
  const day = overrides.day ?? overrides.visitDay ?? TODAY;
  const minute = overrides.minute ?? 12 * 60;
  return {
    visitDay: day,
    arrivedAt: overrides.arrivedAt ?? taipeiTimeAt(day, minute),
    category: overrides.category ?? 'ramen',
    inNightMarket: overrides.inNightMarket ?? false,
  };
}

function repeat(count: number, factory: (i: number) => TitleStamp): TitleStamp[] {
  return Array.from({ length: count }, (_, i) => factory(i));
}

describe('computeTitle (§12.5)', () => {
  it('defaults to newbie when no rule matches', () => {
    expect(computeTitle([], NOW)).toBe('newbie');
    expect(
      computeTitle(
        repeat(TITLE_CUISINE_MIN_STAMPS - 1, () => makeStamp({ category: 'ramen' })),
        NOW,
      ),
    ).toBe('newbie');
  });

  it('enforces late_night threshold (4 vs 5) and Taipei arrival minute boundaries', () => {
    const insideMinutes = [
      TITLE_LATE_NIGHT_START_MIN,
      23 * 60 + 59,
      0,
      TITLE_LATE_NIGHT_END_MIN - 1,
    ];
    const outsideMinutes = [TITLE_LATE_NIGHT_START_MIN - 1, TITLE_LATE_NIGHT_END_MIN];

    for (const min of insideMinutes) {
      expect(
        computeTitle(
          repeat(TITLE_LATE_NIGHT_MIN_STAMPS - 1, () => makeStamp({ minute: min })),
          NOW,
        ),
      ).toBe('newbie');
      expect(
        computeTitle(
          repeat(TITLE_LATE_NIGHT_MIN_STAMPS, () => makeStamp({ minute: min })),
          NOW,
        ),
      ).toBe('late_night');
    }

    for (const min of outsideMinutes) {
      expect(
        computeTitle(
          repeat(TITLE_LATE_NIGHT_MIN_STAMPS, (i) =>
            makeStamp({
              minute: min,
              category: NON_BREAKFAST_CUISINES[i % NON_BREAKFAST_CUISINES.length],
            }),
          ),
          NOW,
        ),
      ).toBe('newbie');
    }
  });

  it('enforces night_market threshold (4 vs 5)', () => {
    expect(
      computeTitle(
        repeat(TITLE_NIGHT_MARKET_MIN_STAMPS - 1, () => makeStamp({ inNightMarket: true })),
        NOW,
      ),
    ).toBe('newbie');
    expect(
      computeTitle(
        repeat(TITLE_NIGHT_MARKET_MIN_STAMPS, () => makeStamp({ inNightMarket: true })),
        NOW,
      ),
    ).toBe('night_market');
  });

  it('enforces breakfast threshold (4 vs 5) by category OR arrival minute boundaries', () => {
    expect(
      computeTitle(
        repeat(TITLE_BREAKFAST_MIN_STAMPS - 1, () => makeStamp({ category: 'breakfast' })),
        NOW,
      ),
    ).toBe('newbie');
    expect(
      computeTitle(
        repeat(TITLE_BREAKFAST_MIN_STAMPS, () => makeStamp({ category: 'breakfast' })),
        NOW,
      ),
    ).toBe('breakfast');

    const insideMinutes = [TITLE_BREAKFAST_START_MIN, TITLE_BREAKFAST_END_MIN - 1];
    const outsideMinutes = [TITLE_BREAKFAST_START_MIN - 1, TITLE_BREAKFAST_END_MIN];

    for (const min of insideMinutes) {
      expect(
        computeTitle(
          repeat(TITLE_BREAKFAST_MIN_STAMPS, () => makeStamp({ minute: min })),
          NOW,
        ),
      ).toBe('breakfast');
    }
    for (const min of outsideMinutes) {
      expect(
        computeTitle(
          repeat(TITLE_BREAKFAST_MIN_STAMPS, (i) =>
            makeStamp({
              minute: min,
              category: NON_BREAKFAST_CUISINES[i % NON_BREAKFAST_CUISINES.length],
            }),
          ),
          NOW,
        ),
      ).toBe('newbie');
    }
  });

  it('enforces every cuisine title threshold (4 vs 5) and regular (19 vs 20)', () => {
    const cuisineTitles: CuisineKey[] = [
      'ramen',
      'noodles',
      'dessert',
      'coffee',
      'bento',
      'snack',
      'drink',
      'curry',
    ];
    for (const cuisine of cuisineTitles) {
      expect(
        computeTitle(
          repeat(TITLE_CUISINE_MIN_STAMPS - 1, () => makeStamp({ category: cuisine })),
          NOW,
        ),
      ).toBe('newbie');
      expect(
        computeTitle(
          repeat(TITLE_CUISINE_MIN_STAMPS, () => makeStamp({ category: cuisine })),
          NOW,
        ),
      ).toBe(cuisine);
    }

    expect(
      computeTitle(
        repeat(TITLE_REGULAR_MIN_STAMPS - 1, (i) =>
          makeStamp({ category: NON_BREAKFAST_CUISINES[i % NON_BREAKFAST_CUISINES.length] }),
        ),
        NOW,
      ),
    ).toBe('newbie');
    expect(
      computeTitle(
        repeat(TITLE_REGULAR_MIN_STAMPS, (i) =>
          makeStamp({ category: NON_BREAKFAST_CUISINES[i % NON_BREAKFAST_CUISINES.length] }),
        ),
        NOW,
      ),
    ).toBe('regular');
  });

  it('includes visitDay today-(WINDOW-1) and excludes today-WINDOW', () => {
    const inDay = addDays(TODAY, -(TITLE_WINDOW_DAYS - 1));
    const outDay = addDays(TODAY, -TITLE_WINDOW_DAYS);

    expect(
      computeTitle(
        repeat(TITLE_CUISINE_MIN_STAMPS, () => makeStamp({ day: inDay, category: 'ramen' })),
        NOW,
      ),
    ).toBe('ramen');

    expect(
      computeTitle(
        repeat(TITLE_CUISINE_MIN_STAMPS, () => makeStamp({ day: outDay, category: 'ramen' })),
        NOW,
      ),
    ).toBe('newbie');
  });

  it('follows TITLES priority order when multiple rules match', () => {
    const lateAndRamen = [
      ...repeat(TITLE_LATE_NIGHT_MIN_STAMPS, () =>
        makeStamp({ minute: TITLE_LATE_NIGHT_START_MIN, category: 'ramen' }),
      ),
    ];
    expect(computeTitle(lateAndRamen, NOW)).toBe('late_night');

    const ramenAndDessert = [
      ...repeat(TITLE_CUISINE_MIN_STAMPS, () => makeStamp({ category: 'dessert' })),
      ...repeat(TITLE_CUISINE_MIN_STAMPS, () => makeStamp({ category: 'ramen' })),
    ];
    const ramenIdx = TITLES.findIndex((t) => t.key === 'ramen');
    const dessertIdx = TITLES.findIndex((t) => t.key === 'dessert');
    expect(ramenIdx).toBeLessThan(dessertIdx);
    expect(computeTitle(ramenAndDessert, NOW)).toBe('ramen');
  });
});
