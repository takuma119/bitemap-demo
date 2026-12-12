/**
 * The stage-demo 24/7 rehearsal guard for hero places: on a
 * `DEMO_SCENARIO=on` deployment the curated CYCU shops always report open,
 * whatever the wall-clock hour, so a late-night rehearsal behaves exactly
 * like a daytime one. Everything else keeps its real opening hours.
 */
import { openState, type HoursInterval, type OpenState, type WeeklyHours } from '@bitemap/shared';

import { demoScenarioEnabled } from '../demo/dwell';

/** The hero shops that stay open around the clock during a stage rehearsal. */
export const STAGE_DEMO_HERO_PLACE_NAMES = [
  '拉麵職人',
  '阿嬤便當',
  '巷口咖哩',
  '實踐路牛肉麵',
  '夜市豆花',
  '早安蛋餅屋',
] as const;

const HERO_NAME_SET: ReadonlySet<string> = new Set(STAGE_DEMO_HERO_PLACE_NAMES);

/** All-day hours for every weekday (the rehearsal-guard substitution). */
export const STAGE_DEMO_ALL_DAY_HOURS: readonly HoursInterval[] = [0, 1, 2, 3, 4, 5, 6].map(
  (weekday) => ({ weekday, openMin: 0, closeMin: 1440 }),
);

/** True for a hero place on an enabled stage-demo deployment. */
export function isStageDemoHeroPlace(name: string, demoScenario?: boolean): boolean {
  return demoScenarioEnabled(demoScenario) && HERO_NAME_SET.has(name);
}

/** The hours to use for `name`: all-day for heroes during a rehearsal, else the real hours. */
export function stageDemoHoursForPlace(
  name: string,
  hours: WeeklyHours,
  demoScenario?: boolean,
): WeeklyHours {
  return isStageDemoHeroPlace(name, demoScenario) ? STAGE_DEMO_ALL_DAY_HOURS : hours;
}

/** The open state to report for `name` at `now` (heroes report open during a rehearsal). */
export function stageDemoOpenState(
  name: string,
  hours: WeeklyHours,
  now: number,
  demoScenario?: boolean,
): OpenState | null {
  if (isStageDemoHeroPlace(name, demoScenario)) {
    return { open: true, closesAt: null, opensAt: null };
  }
  return openState(hours, now);
}
