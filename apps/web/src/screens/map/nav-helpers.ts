/**
 * Pure formatting and ETA-throttle helpers for `map-nav` (`rules.md` §10, §11.1).
 */
import { stepTextZh, type NavRouteOutput, type NavStep, type RouteProgress } from '@bitemap/shared';

export type ManeuverKind = 'left' | 'right' | 'straight' | 'uturn' | 'arrive';

export const ETA_SEND_MIN_INTERVAL_MS = 15_000;

const TAIPEI_HHMM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Formats an epoch timestamp as `HH:MM` in `Asia/Taipei`. */
export function formatTaipeiHHMM(epochMs: number): string {
  return TAIPEI_HHMM.format(new Date(epochMs));
}

/** Rounds a distance in metres to the nearest 10 m (`screens.md` map-nav). */
export function roundDistance10M(meters: number): number {
  return Math.max(0, Math.round(meters / 10) * 10);
}

/** Maps a route step to the five turn-card maneuver icons. */
export function maneuverKind(
  step: Pick<NavStep, 'maneuver' | 'modifier'> | undefined,
): ManeuverKind {
  if (step === undefined) return 'straight';
  if (step.maneuver === 'arrive') return 'arrive';
  switch (step.modifier) {
    case 'left':
    case 'sharp left':
    case 'slight left':
      return 'left';
    case 'right':
    case 'sharp right':
    case 'slight right':
      return 'right';
    case 'uturn':
      return 'uturn';
    default:
      return 'straight';
  }
}

export interface TurnCardView {
  kind: ManeuverKind;
  title: string;
  subtitle: string;
  distanceToNextM: number;
  remainingMin: number;
  remainingM: number;
  etaHHMM: string;
}

/**
 * Formats the turn card and sheet summary from `routeProgress` output.
 * Fallback routes show the straight-line 「往{place}方向走」 prompt.
 */
export function formatTurnCard(
  route: NavRouteOutput,
  progress: RouteProgress,
  placeName: string,
): TurnCardView {
  const step = route.steps[progress.nextStepIndex];
  const distanceToNextM = roundDistance10M(progress.distanceToNextM);
  const remainingM = roundDistance10M(progress.remainingM);
  const remainingMin = Math.max(0, Math.ceil(progress.remainingS / 60));
  const etaHHMM = formatTaipeiHHMM(progress.etaAt);

  let title: string;
  if (route.fallback) {
    const trimmed = placeName.trim();
    title = trimmed.length > 0 ? `往${trimmed}方向走` : '往目的地方向走';
  } else if (step !== undefined) {
    title = step.textZh || stepTextZh(step, placeName);
  } else {
    title = stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, placeName);
  }

  return {
    kind: route.fallback ? 'straight' : maneuverKind(step),
    title,
    subtitle: `再走 ${distanceToNextM} 公尺 · ${etaHHMM} 抵達`,
    distanceToNextM,
    remainingMin,
    remainingM,
    etaHHMM,
  };
}

export interface EtaThrottle {
  /** Report the latest remaining minutes at `now` (ms). Sends if allowed. */
  report(minutes: number, now: number): boolean;
  /** Send `null` to clear the ETA (used on 結束, never on arrival). */
  clear(): void;
}

/**
 * Throttles `meals.setEta` calls (`rules.md` §11.1):
 * - Sends once when navigation starts.
 * - Sends again only when `minutes` changes AND at least `intervalMs` (15 s)
 *   have elapsed since the previous send.
 * - `clear()` sends `null` unconditionally.
 */
export function createEtaThrottle(
  send: (minutes: number | null) => void,
  intervalMs: number = ETA_SEND_MIN_INTERVAL_MS,
): EtaThrottle {
  let lastSentMin: number | null = null;
  let lastSentAt: number | null = null;

  return {
    report(minutes: number, now: number): boolean {
      const normalized = Math.max(0, Math.round(minutes));
      if (lastSentAt === null) {
        lastSentMin = normalized;
        lastSentAt = now;
        send(normalized);
        return true;
      }
      if (normalized === lastSentMin) return false;
      if (now - lastSentAt < intervalMs) return false;
      lastSentMin = normalized;
      lastSentAt = now;
      send(normalized);
      return true;
    },
    clear(): void {
      lastSentMin = null;
      lastSentAt = null;
      send(null);
    },
  };
}
