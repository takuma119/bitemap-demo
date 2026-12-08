import { TITLES, type CuisineKey, type TitleKey } from './catalogs';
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
import { addDays, taipeiDay, taipeiMinute } from './time';

export interface TitleStamp {
  visitDay: string;
  arrivedAt: number;
  category: CuisineKey;
  inNightMarket: boolean;
}

/**
 * §12.5 titles over the last 60 Taipei days (`visitDay ∈ [today−59, today]`).
 * First match wins, in `TITLES` order.
 */
export function computeTitle(stamps: readonly TitleStamp[], now: number): TitleKey {
  const today = taipeiDay(now);
  const windowStart = addDays(today, -(TITLE_WINDOW_DAYS - 1));

  let total = 0;
  let lateNight = 0;
  let nightMarket = 0;
  let breakfast = 0;
  const byCuisine = new Map<CuisineKey, number>();

  for (const stamp of stamps) {
    if (stamp.visitDay < windowStart || stamp.visitDay > today) continue;
    total += 1;

    const minute = taipeiMinute(stamp.arrivedAt);
    if (minute >= TITLE_LATE_NIGHT_START_MIN || minute < TITLE_LATE_NIGHT_END_MIN) {
      lateNight += 1;
    }
    if (stamp.inNightMarket) {
      nightMarket += 1;
    }
    if (
      stamp.category === 'breakfast' ||
      (minute >= TITLE_BREAKFAST_START_MIN && minute < TITLE_BREAKFAST_END_MIN)
    ) {
      breakfast += 1;
    }
    byCuisine.set(stamp.category, (byCuisine.get(stamp.category) ?? 0) + 1);
  }

  for (const def of TITLES) {
    switch (def.key) {
      case 'late_night':
        if (lateNight >= TITLE_LATE_NIGHT_MIN_STAMPS) return def.key;
        break;
      case 'night_market':
        if (nightMarket >= TITLE_NIGHT_MARKET_MIN_STAMPS) return def.key;
        break;
      case 'breakfast':
        if (breakfast >= TITLE_BREAKFAST_MIN_STAMPS) return def.key;
        break;
      case 'regular':
        if (total >= TITLE_REGULAR_MIN_STAMPS) return def.key;
        break;
      case 'newbie':
        return def.key;
      default: {
        const count = byCuisine.get(def.key) ?? 0;
        if (count >= TITLE_CUISINE_MIN_STAMPS) return def.key;
        break;
      }
    }
  }

  return 'newbie';
}
