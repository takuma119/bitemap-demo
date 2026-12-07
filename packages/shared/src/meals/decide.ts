import { DECK_MAX_ROUNDS } from '../constants';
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
  const uint32 =
    (((digest[0] ?? 0) << 24) |
      ((digest[1] ?? 0) << 16) |
      ((digest[2] ?? 0) << 8) |
      (digest[3] ?? 0)) >>>
    0;
  return uint32 % n;
}

/**
 * The pure decision for one round (§8.5); throws on an empty candidate list.
 * Works off orderings (score, position) so the result never depends on the
 * order of the input arrays.
 */
export function decide(input: DecideInput, hmacSha256: HmacSha256): Decision {
  if (input.candidates.length === 0) throw new Error('decide needs at least one candidate');

  const memberKeys = new Set(input.members.map((member) => member.key));
  const likes = new Map<string, number>();
  for (const candidate of input.candidates) likes.set(candidate.placeId, 0);
  for (const swipe of input.swipes) {
    if (swipe.liked && memberKeys.has(swipe.memberKey)) {
      likes.set(swipe.placeId, (likes.get(swipe.placeId) ?? 0) + 1);
    }
  }

  const byScore = [...input.candidates].sort(
    (a, b) => b.score - a.score || a.position - b.position,
  );
  const best = byScore[0]!;
  const likesOf = (candidate: DecideCandidate): number => likes.get(candidate.placeId) ?? 0;

  if (input.trigger === 'all_finished' && input.members.length >= 1) {
    const unanimous = byScore.find((candidate) => likesOf(candidate) === input.members.length);
    if (unanimous !== undefined) return { kind: 'unanimous', placeId: unanimous.placeId };
  }

  const maxLikes = Math.max(...input.candidates.map(likesOf));
  if (maxLikes === 0) {
    if (input.trigger === 'all_finished' && input.round < DECK_MAX_ROUNDS) {
      return { kind: 'redeal', nextRound: input.round + 1 };
    }
    return { kind: 'fallback', placeId: best.placeId };
  }

  const tied = input.candidates
    .filter((candidate) => likesOf(candidate) === maxLikes)
    .sort((a, b) => a.position - b.position);
  const first = tied[0]!;
  if (tied.length === 1) return { kind: 'most', placeId: first.placeId };

  const digest = hmacSha256(input.secret, `${input.mealId}|${input.decidedAt}|${input.round}`);
  const winnerIndex = rouletteWinnerIndex(digest, tied.length);
  return {
    kind: 'roulette',
    placeId: tied[winnerIndex]!.placeId,
    tied: tied.map((candidate) => candidate.placeId),
    winnerIndex,
  };
}
