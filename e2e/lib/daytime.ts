/**
 * Wall-clock helpers for e2e specs that must run in Taipei daytime. Between
 * 23:00 and 07:00 Taipei the app is in night mode (`isNight`): the client skips
 * the presence snapshot and the privacy engine hides strangers (§3), so a
 * presence journey that runs at night sees no ghosts at all.
 *
 * Both clocks have to move together: the server through `/api/dev/clock` (the
 * offset is absolute, not additive, so every move is recomputed from the real
 * clock) and each page's `Date.now` through `page.clock.setFixedTime`.
 */
import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Taipei has no DST, so the fixed UTC+8 offset is exact. */
const TAIPEI_OFFSET_MS = 8 * HOUR_MS;

/**
 * The next weekday instant at `hour:minute` Taipei time that is at or after
 * `baseMs`. Weekends are skipped so the pinned day is a working day, and every
 * relative move below keeps the run inside that day.
 */
export function taipeiDaytime(baseMs: number, hour = 12, minute = 0): number {
  // Shifted into UTC fields, a Taipei-local wall clock can be read with
  // getUTC*() and the day arithmetic no longer needs a time zone library.
  const local = baseMs + TAIPEI_OFFSET_MS;
  let candidate = Math.floor(local / DAY_MS) * DAY_MS + hour * HOUR_MS + minute * MINUTE_MS;
  if (candidate < local) candidate += DAY_MS;
  while (isWeekend(candidate)) candidate += DAY_MS;
  return candidate - TAIPEI_OFFSET_MS;
}

/** True for a Saturday or Sunday in the Taipei-shifted frame. */
function isWeekend(taipeiMs: number): boolean {
  const day = new Date(taipeiMs).getUTCDay();
  return day === 0 || day === 6;
}

/** The dev clock offset that puts the server at `targetMs` right now. */
export function clockOffsetFor(targetMs: number, nowMs: number = Date.now()): number {
  return targetMs - nowMs;
}

/**
 * One pinned instant for a whole spec: the server and every page registered
 * with `pin` read the same wall clock, and `advance` moves them together.
 *
 * `page.clock.setFixedTime` fixes `Date.now()` while leaving page timers
 * (polling, debounces, SSE retries) on real time, which these journeys rely on.
 * Client-side throttles read `Date.now`, so a real-time wait that must age a
 * fix also needs an explicit `advance`; there is no `clock.install` here, as
 * faking timers would stall the map and the query polling the specs wait on.
 */
export interface DaytimeClock {
  /** The instant the clocks read right now (the target plus real drift). */
  readonly nowMs: number;
  /** Pins a freshly created page's `Date.now` to the current instant. */
  pin(page: Page): Promise<void>;
  /**
   * Moves the server and every pinned page forward by `ms`, measured from the
   * server's current time. The real time spent since the last move is kept, so
   * a server-side window (the 5 s presence rate limit) really elapses.
   */
  advance(ms: number): Promise<void>;
  /** Puts the server back on the real clock. */
  reset(): Promise<void>;
}

/**
 * Pins the dev server and the pages to a Taipei weekday noon (or
 * `taipeiDaytime(Date.now())` by default) and returns the handle that moves
 * both clocks together.
 */
export async function startDaytimeClock(
  clock: APIRequestContext,
  baseUrl: string,
): Promise<DaytimeClock> {
  let target = taipeiDaytime(Date.now());
  let setAt = Date.now();
  const pages: Page[] = [];

  /** The server's shifted time now: the target plus the real time since. */
  const current = (): number => target + (Date.now() - setAt);

  const setServer = async (at: number): Promise<void> => {
    const response = await clock.post(`${baseUrl}/api/dev/clock`, {
      data: { offsetMs: clockOffsetFor(at) },
    });
    expect(response.ok(), `POST /api/dev/clock -> ${response.status()}`).toBe(true);
    target = at;
    setAt = Date.now();
  };
  const pin = async (page: Page): Promise<void> => {
    pages.push(page);
    await page.clock.setFixedTime(new Date(current()));
  };

  await setServer(target);

  return {
    get nowMs(): number {
      return current();
    },
    pin,
    async advance(ms: number): Promise<void> {
      await setServer(current() + ms);
      for (const page of pages) await page.clock.setFixedTime(new Date(target));
    },
    async reset(): Promise<void> {
      const response = await clock.post(`${baseUrl}/api/dev/clock`, { data: { offsetMs: 0 } });
      expect(response.ok(), `POST /api/dev/clock -> ${response.status()}`).toBe(true);
    },
  };
}
