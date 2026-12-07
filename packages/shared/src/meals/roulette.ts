/** The 18-item strip with the winner at index 15 (§8.6, L6). */
export function rouletteStrip<T>(tied: readonly T[], winnerIndex: number): T[] {
  void tied;
  void winnerIndex;
  throw new Error('not implemented: WP4.1');
}

export interface SpinTimeline {
  spinStartAt: number;
  spinEndAt: number;
  resultAt: number;
}

/** Timings derived from `decidedAt` (§8.6, L7). */
export function spinTimeline(decidedAt: number): SpinTimeline {
  void decidedAt;
  throw new Error('not implemented: WP4.1');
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
  void windowWidthPx;
  throw new Error('not implemented: WP4.1');
}

/** Strip index under the pointer at `translateX` (§8.6, L7). */
export function roulettePointerIndex(translateX: number, windowWidthPx: number): number {
  void translateX;
  void windowWidthPx;
  throw new Error('not implemented: WP4.1');
}

/** What a client renders at `serverNow` (§8.6, L7). */
export function rouletteFrame(
  serverNow: number,
  decidedAt: number,
  windowWidthPx: number,
): RouletteFrame {
  void serverNow;
  void decidedAt;
  void windowWidthPx;
  throw new Error('not implemented: WP4.1');
}

/** One clock-offset sample from a server response (§8.6, L8). */
export interface ClockSample {
  sentAt: number;
  receivedAt: number;
  serverNow: number;
}

/** Server time minus local time, from the lowest-round-trip sample (L8). */
export function estimateClockOffset(samples: readonly ClockSample[]): number {
  void samples;
  throw new Error('not implemented: WP4.1');
}
