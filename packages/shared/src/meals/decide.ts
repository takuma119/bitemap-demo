import type { HmacSha256 } from './types';

export type DecideTrigger = 'all_finished' | 'host_now' | 'deadline';

export interface DecideCandidate {
  placeId: string;
  position: number;
  score: number;
}

export interface DecideSwipe {
  memberKey: string;
  placeId: string;
  liked: boolean;
}

/** Everything one decision needs (§8.5, L4–L5). */
export interface DecideInput {
  members: readonly { key: string; finished: boolean }[];
  candidates: readonly DecideCandidate[];
  swipes: readonly DecideSwipe[];
  trigger: DecideTrigger;
  mealId: string;
  decidedAt: number;
  round: number;
  secret: string;
}

export type Decision =
  | { kind: 'unanimous' | 'most' | 'fallback'; placeId: string }
  | { kind: 'roulette'; placeId: string; tied: string[]; winnerIndex: number }
  | { kind: 'redeal'; nextRound: number };

/** `uint32` of digest bytes 0..3 big-endian, modulo `n` (L5). */
export function rouletteWinnerIndex(digest: Uint8Array, n: number): number {
  void digest;
  void n;
  throw new Error('not implemented: WP4.1');
}

/** The pure decision for one round (§8.5); throws on an empty candidate list. */
export function decide(input: DecideInput, hmacSha256: HmacSha256): Decision {
  void input;
  void hmacSha256;
  throw new Error('not implemented: WP4.1');
}
