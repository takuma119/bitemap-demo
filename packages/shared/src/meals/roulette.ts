import {
  ROULETTE_GAP_PX,
  ROULETTE_ITEM_WIDTH_PX,
  ROULETTE_LANDING_INDEX,
  ROULETTE_STRIP_ITEMS,
  ROULETTE_STRIP_PAD_PX,
  SPIN_DURATION_MS,
  SPIN_RESULT_DELAY_MS,
  SPIN_START_DELAY_MS,
} from '../constants';

/** The 18-item strip with the winner at index 15 (§8.6, L6). */
export function rouletteStrip<T>(tied: readonly T[], winnerIndex: number): T[] {
  const n = tied.length;
  const k = (((winnerIndex - ROULETTE_LANDING_INDEX) % n) + n) % n;
  return Array.from({ length: ROULETTE_STRIP_ITEMS }, (_, i) => tied[(i + k) % n]!);
}

export interface SpinTimeline {
  spinStartAt: number;
  spinEndAt: number;
  resultAt: number;
}

/** Timings derived from `decidedAt` (§8.6, L7). */
export function spinTimeline(decidedAt: number): SpinTimeline {
  const spinStartAt = decidedAt + SPIN_START_DELAY_MS;
  const spinEndAt = spinStartAt + SPIN_DURATION_MS;
  return { spinStartAt, spinEndAt, resultAt: spinEndAt + SPIN_RESULT_DELAY_MS };
}

/** Width one strip step covers, including its gap. */
const ROULETTE_STEP_PX = ROULETTE_ITEM_WIDTH_PX + ROULETTE_GAP_PX;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export type RoulettePhase = 'countdown' | 'spinning' | 'landed' | 'result';

export interface RouletteFrame {
  phase: RoulettePhase;
  countdown: number;
  progress: number;
  translateX: number;
}

/** Strip offset that puts the winner under the pointer (§8.6, L7). */
export function rouletteLandingX(windowWidthPx: number): number {
  return (
    windowWidthPx / 2 -
    (ROULETTE_STRIP_PAD_PX + ROULETTE_LANDING_INDEX * ROULETTE_STEP_PX + ROULETTE_ITEM_WIDTH_PX / 2)
  );
}

/** Strip index under the pointer at `translateX` (§8.6, L7). */
export function roulettePointerIndex(translateX: number, windowWidthPx: number): number {
  return Math.floor(
    (windowWidthPx / 2 - translateX - ROULETTE_STRIP_PAD_PX + ROULETTE_STRIP_PAD_PX / 2) /
      ROULETTE_STEP_PX,
  );
}

/** What a client renders at `serverNow` (§8.6, L7). */
export function rouletteFrame(
  serverNow: number,
  decidedAt: number,
  windowWidthPx: number,
): RouletteFrame {
  const { spinStartAt, spinEndAt, resultAt } = spinTimeline(decidedAt);

  if (serverNow < spinStartAt) {
    const countdown = clamp(Math.ceil((spinStartAt - serverNow) / 1_000), 1, 3);
    return { phase: 'countdown', countdown, progress: 0, translateX: 0 };
  }

  const t = clamp((serverNow - spinStartAt) / SPIN_DURATION_MS, 0, 1);
  const eased = 1 - (1 - t) ** 4;
  const translateX = rouletteLandingX(windowWidthPx) * eased;

  if (serverNow < spinEndAt) return { phase: 'spinning', countdown: 0, progress: t, translateX };
  if (serverNow < resultAt) return { phase: 'landed', countdown: 0, progress: 1, translateX };
  return { phase: 'result', countdown: 0, progress: 1, translateX };
}

/** One clock-offset sample from a server response (§8.6, L8). */
export interface ClockSample {
  sentAt: number;
  receivedAt: number;
  serverNow: number;
}

/** Server time minus local time, from the lowest-round-trip sample (L8). */
export function estimateClockOffset(samples: readonly ClockSample[]): number {
  if (samples.length === 0) throw new Error('estimateClockOffset needs at least one sample');
  let best = samples[0]!;
  let bestRoundTrip = best.receivedAt - best.sentAt;
  for (const sample of samples.slice(1)) {
    const roundTrip = sample.receivedAt - sample.sentAt;
    if (roundTrip < bestRoundTrip) {
      best = sample;
      bestRoundTrip = roundTrip;
    }
  }
  return best.serverNow - (best.sentAt + best.receivedAt) / 2;
}
