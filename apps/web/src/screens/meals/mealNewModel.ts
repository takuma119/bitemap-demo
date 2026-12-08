/**
 * Pure rules behind 發起約飯 (WP4.3): the time-wheel options and their default,
 * and snapping a meeting point to a town spot. Kept out of the screen so the
 * unit test can scan the rule minute by minute.
 */
import {
  MEAL_SPOT_SNAP_M,
  addDays,
  haversineM,
  meetAtValid,
  taipeiDay,
  taipeiMinute,
  taipeiTimeAt,
} from '@bitemap/shared';

/** The wheel's hour column: 09 through 23, as v5 labels them. */
export const MEAL_HOURS = Array.from({ length: 15 }, (_, index) => index + 9);

/** The wheel's minute column: :00, :05 … :55. */
export const MEAL_MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);

export interface MealTimeSelection {
  /** 0 = today, 1 = tomorrow (Taipei). */
  day: 0 | 1;
  hourIndex: number;
  minuteIndex: number;
}

/** The instant a wheel selection stands for. */
export function selectionInstant(now: number, selection: MealTimeSelection): number {
  const minuteOfDay =
    (MEAL_HOURS[selection.hourIndex] ?? 9) * 60 + (MEAL_MINUTES[selection.minuteIndex] ?? 0);
  return taipeiTimeAt(addDays(taipeiDay(now), selection.day), minuteOfDay);
}

/** Whether the server will accept this selection at `now`. */
export function selectionValid(now: number, selection: MealTimeSelection): boolean {
  return meetAtValid(selectionInstant(now, selection), now);
}

/** The earliest enabled row of one day, or null when that day has none. */
export function firstEnabledSelection(now: number, day: 0 | 1): MealTimeSelection | null {
  for (let hourIndex = 0; hourIndex < MEAL_HOURS.length; hourIndex += 1) {
    for (let minuteIndex = 0; minuteIndex < MEAL_MINUTES.length; minuteIndex += 1) {
      const selection: MealTimeSelection = { day, hourIndex, minuteIndex };
      if (selectionValid(now, selection)) return selection;
    }
  }
  return null;
}

/** The first enabled row scanning today and then tomorrow. */
export function firstEnabledOverall(now: number): MealTimeSelection | null {
  return firstEnabledSelection(now, 0) ?? firstEnabledSelection(now, 1);
}

/**
 * The default: the next :00 or :30 at least 30 minutes from now, clamped into
 * the wheel's 09:00–23:30 window; tomorrow 09:00 when today has none.
 */
export function defaultMealSelection(now: number): MealTimeSelection {
  const target = now + 30 * 60_000;
  let day: 0 | 1 = taipeiDay(target) === taipeiDay(now) ? 0 : 1;
  let minuteOfDay = Math.ceil(taipeiMinute(target) / 30) * 30;
  if (minuteOfDay >= 24 * 60) {
    day = 1;
    minuteOfDay = 0;
  }
  const earliest = MEAL_HOURS[0] === undefined ? 9 * 60 : MEAL_HOURS[0] * 60;
  const latest = (MEAL_HOURS[MEAL_HOURS.length - 1] ?? 23) * 60 + 30;
  if (minuteOfDay < earliest) minuteOfDay = earliest;
  if (minuteOfDay > latest) {
    day = 1;
    minuteOfDay = earliest;
  }
  return {
    day,
    hourIndex: Math.floor(minuteOfDay / 60) - 9,
    minuteIndex: (minuteOfDay % 60) / 5,
  };
}

/**
 * A wheel value the user landed on, moved forward to the first enabled row
 * (today's rows before the lead time, and a fully passed today, are disabled).
 */
export function resolveMealSelection(now: number, requested: MealTimeSelection): MealTimeSelection {
  if (selectionValid(now, requested)) return requested;
  for (let hourIndex = requested.hourIndex; hourIndex < MEAL_HOURS.length; hourIndex += 1) {
    const firstMinute = hourIndex === requested.hourIndex ? requested.minuteIndex : 0;
    for (let minuteIndex = firstMinute; minuteIndex < MEAL_MINUTES.length; minuteIndex += 1) {
      const selection: MealTimeSelection = { day: requested.day, hourIndex, minuteIndex };
      if (selectionValid(now, selection)) return selection;
    }
  }
  if (requested.day === 0) {
    const tomorrow = firstEnabledSelection(now, 1);
    if (tomorrow !== null) return tomorrow;
  }
  return requested;
}

/** 「今天 12:30」 / 「明天 9:00」, the summary pill next to 幾點？. */
export function mealTimeSummary(selection: MealTimeSelection): string {
  const day = selection.day === 0 ? '今天' : '明天';
  const hour = MEAL_HOURS[selection.hourIndex] ?? 9;
  const minute = String(MEAL_MINUTES[selection.minuteIndex] ?? 0).padStart(2, '0');
  return `${day} ${hour}:${minute}`;
}

export interface MeetSpot {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export type MeetSnap =
  | { kind: 'spot'; spotId: string; label: string; lat: number; lng: number }
  | { kind: 'point'; label: string; lat: number; lng: number };

/**
 * A meeting-point tap: within `MEAL_SPOT_SNAP_M` of the nearest town spot it
 * becomes that spot (`{spotId}`), otherwise a free point labelled
 * 「{nearest}附近」.
 */
export function snapMeet(
  spots: readonly MeetSpot[],
  lat: number,
  lng: number,
  snapM: number = MEAL_SPOT_SNAP_M,
): MeetSnap | null {
  let nearest: MeetSpot | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const spot of spots) {
    const distance = haversineM({ lat, lng }, { lat: spot.lat, lng: spot.lng });
    if (distance < nearestDistance) {
      nearest = spot;
      nearestDistance = distance;
    }
  }
  if (nearest === null) return null;
  if (nearestDistance <= snapM) {
    return {
      kind: 'spot',
      spotId: nearest.id,
      label: nearest.name,
      lat: nearest.lat,
      lng: nearest.lng,
    };
  }
  return { kind: 'point', label: `${nearest.name}附近`, lat, lng };
}
