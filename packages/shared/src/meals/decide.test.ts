import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DECK_MAX_ROUNDS } from '../constants';
import { mulberry32, type Rng } from '../ids';
import {
  decide,
  rouletteWinnerIndex,
  type DecideCandidate,
  type DecideInput,
  type DecideSwipe,
  type DecideTrigger,
  type Decision,
} from './decide';
import type { HmacSha256 } from './types';

const NOW = 1_800_000_000_000;

function hmacSha256(key: string, message: string): Uint8Array {
  return createHmac('sha256', key).update(message).digest();
}

const hmac: HmacSha256 = hmacSha256;

/** Bytes 0..3 of `digest` read as a big-endian uint32. */
function uint32BE(digest: Uint8Array): number {
  return ((digest[0]! << 24) | (digest[1]! << 16) | (digest[2]! << 8) | digest[3]!) >>> 0;
}

function randInt(rng: Rng, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randInt(rng, i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

const TRIGGERS: readonly DecideTrigger[] = ['all_finished', 'host_now', 'deadline'];

/**
 * Straightforward oracle transcribed from §8.5 and L4–L5. Plain loops, no
 * cleverness: the implementation must agree with this on every field.
 */
function referenceDecide(input: DecideInput, hmacFn: HmacSha256): Decision {
  if (input.candidates.length === 0) throw new Error('candidates must not be empty');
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

  if (input.trigger === 'all_finished' && input.members.length >= 1) {
    const unanimous = byScore.filter(
      (candidate) => likes.get(candidate.placeId) === input.members.length,
    );
    if (unanimous.length > 0) {
      return { kind: 'unanimous', placeId: unanimous[0]!.placeId };
    }
  }

  const maxLikes = Math.max(...input.candidates.map((candidate) => likes.get(candidate.placeId)!));
  if (maxLikes === 0) {
    if (input.trigger === 'all_finished' && input.round < DECK_MAX_ROUNDS) {
      return { kind: 'redeal', nextRound: input.round + 1 };
    }
    return { kind: 'fallback', placeId: best.placeId };
  }

  const tiedByPosition = [...input.candidates]
    .filter((candidate) => likes.get(candidate.placeId) === maxLikes)
    .sort((a, b) => a.position - b.position);
  if (tiedByPosition.length === 1) {
    return { kind: 'most', placeId: tiedByPosition[0]!.placeId };
  }
  const digest = hmacFn(input.secret, `${input.mealId}|${input.decidedAt}|${input.round}`);
  const winnerIndex = uint32BE(digest) % tiedByPosition.length;
  return {
    kind: 'roulette',
    placeId: tiedByPosition[winnerIndex]!.placeId,
    tied: tiedByPosition.map((candidate) => candidate.placeId),
    winnerIndex,
  };
}

/**
 * Seeded case generator. Random swipes mostly yield `most`/`roulette`; the
 * first three branches deliberately build `redeal`, `unanimous` and
 * `fallback` cases so the coverage assertion below is meaningful.
 */
function generateCase(rng: Rng, index: number): DecideInput {
  const memberCount = 1 + randInt(rng, 6);
  const members = Array.from({ length: memberCount }, (_, i) => ({
    key: `m${i}`,
    finished: rng() < 0.5,
  }));

  const candidateCount = 1 + randInt(rng, 6);
  const candidates: DecideCandidate[] = Array.from({ length: candidateCount }, (_, i) => ({
    placeId: `p${i}`,
    position: i,
    score: rng(),
  }));
  if (candidateCount >= 2 && rng() < 0.2) {
    const i = randInt(rng, candidateCount);
    let j = randInt(rng, candidateCount - 1);
    if (j >= i) j += 1;
    candidates[j]!.score = candidates[i]!.score;
  }

  const target = rng();
  let trigger = TRIGGERS[randInt(rng, TRIGGERS.length)]!;
  let round = 1 + randInt(rng, 4);
  let forceZeroLikes = false;
  let forceUnanimous = false;
  if (target < 0.12) {
    forceZeroLikes = true;
    trigger = 'all_finished';
    round = 1 + randInt(rng, 2);
  } else if (target < 0.27) {
    forceUnanimous = true;
    trigger = 'all_finished';
  } else if (target < 0.42) {
    forceZeroLikes = true;
    if (rng() < 0.5) {
      trigger = 'all_finished';
      round = 3 + randInt(rng, 2);
    } else {
      trigger = rng() < 0.5 ? 'host_now' : 'deadline';
    }
  }

  const unanimousPlaces = new Set(
    shuffled(candidates, rng)
      .slice(0, 1 + randInt(rng, candidateCount))
      .map((candidate) => candidate.placeId),
  );

  const swipes: DecideSwipe[] = [];
  for (const member of members) {
    for (const candidate of candidates) {
      if (forceZeroLikes) {
        if (rng() < 0.5) {
          swipes.push({ memberKey: member.key, placeId: candidate.placeId, liked: false });
        }
        continue;
      }
      if (forceUnanimous && unanimousPlaces.has(candidate.placeId)) {
        swipes.push({ memberKey: member.key, placeId: candidate.placeId, liked: true });
        continue;
      }
      const roll = rng();
      if (roll < 0.35) {
        swipes.push({ memberKey: member.key, placeId: candidate.placeId, liked: true });
      } else if (roll < 0.65) {
        swipes.push({ memberKey: member.key, placeId: candidate.placeId, liked: false });
      }
    }
  }

  // ~5% of cases carry swipes from a key that is not a member; they are ignored.
  if (rng() < 0.05) {
    const extra = 1 + randInt(rng, 2);
    for (let e = 0; e < extra; e += 1) {
      swipes.push({
        memberKey: 'x:stranger',
        placeId: candidates[randInt(rng, candidateCount)]!.placeId,
        liked: true,
      });
    }
  }

  return {
    members,
    candidates,
    swipes,
    trigger,
    mealId: `meal-${index}`,
    decidedAt: NOW + index * 1_000,
    round,
    secret: 'case-secret',
  };
}

function fixedInput(overrides: Partial<DecideInput> = {}): DecideInput {
  return {
    members: [
      { key: 'm0', finished: true },
      { key: 'm1', finished: true },
    ],
    candidates: [
      { placeId: 'p0', position: 0, score: 0.9 },
      { placeId: 'p1', position: 1, score: 0.8 },
      { placeId: 'p2', position: 2, score: 0.7 },
    ],
    swipes: [],
    trigger: 'host_now',
    mealId: 'meal-fixed',
    decidedAt: NOW,
    round: 1,
    secret: 'fixed-secret',
    ...overrides,
  };
}

describe('decide', () => {
  it('matches the reference implementation on 20,000 seeded random cases', () => {
    const rng = mulberry32(0x8f3a_91b7);
    const counts = new Map<string, number>();
    for (let i = 0; i < 20_000; i += 1) {
      const input = generateCase(rng, i);
      const expected = referenceDecide(input, hmac);
      const actual = decide(input, hmac);
      expect(actual).toEqual(expected);
      counts.set(expected.kind, (counts.get(expected.kind) ?? 0) + 1);
    }
    for (const kind of ['unanimous', 'most', 'roulette', 'fallback', 'redeal']) {
      expect(counts.get(kind) ?? 0).toBeGreaterThanOrEqual(200);
    }
  });

  it('is deterministic and ignores the order of its input arrays', () => {
    const rng = mulberry32(0x2b17c4d3);
    for (let i = 0; i < 500; i += 1) {
      const input = generateCase(rng, i);
      const first = decide(input, hmac);
      expect(decide(input, hmac)).toEqual(first);

      const reshuffled: DecideInput = {
        ...input,
        members: shuffled(input.members, rng),
        candidates: shuffled(input.candidates, rng),
        swipes: shuffled(input.swipes, rng),
      };
      expect(decide(reshuffled, hmac)).toEqual(first);
    }
  });

  it('draws the roulette winner from HMAC(secret, mealId|decidedAt|round)', () => {
    const secret = 'roulette-secret';
    const mealId = 'meal-roulette';
    const decidedAt = NOW + 12_345;
    const round = 2;
    const members = [
      { key: 'm0', finished: true },
      { key: 'm1', finished: true },
    ];
    for (let tiedCount = 2; tiedCount <= 6; tiedCount += 1) {
      const candidates: DecideCandidate[] = Array.from({ length: tiedCount }, (_, i) => ({
        placeId: `t${i}`,
        position: i,
        score: 1 - i * 0.1,
      }));
      const swipes: DecideSwipe[] = members.flatMap((member) =>
        candidates.map((candidate) => ({
          memberKey: member.key,
          placeId: candidate.placeId,
          liked: true,
        })),
      );
      const input: DecideInput = {
        members,
        candidates,
        swipes,
        trigger: 'host_now',
        mealId,
        decidedAt,
        round,
        secret,
      };
      const decision = decide(input, hmac);
      if (decision.kind !== 'roulette') throw new Error('expected a roulette decision');

      const digest = createHmac('sha256', secret)
        .update(`${mealId}|${decidedAt}|${round}`)
        .digest();
      expect(decision.winnerIndex).toBe(uint32BE(digest) % tiedCount);
      expect(decision.placeId).toBe(decision.tied[decision.winnerIndex]);
      expect(decision.tied).toEqual(candidates.map((candidate) => candidate.placeId));

      // `tied` is ordered by position, not by array order.
      const reordered: DecideInput = {
        ...input,
        candidates: [...candidates].reverse(),
      };
      expect(decide(reordered, hmac)).toEqual(decision);
    }
  });

  it('reduces the first four digest bytes big-endian modulo n', () => {
    const digestStartingWith = (value: number): Uint8Array => {
      const bytes = new Uint8Array(32);
      bytes[0] = (value >>> 24) & 0xff;
      bytes[1] = (value >>> 16) & 0xff;
      bytes[2] = (value >>> 8) & 0xff;
      bytes[3] = value & 0xff;
      return bytes;
    };
    for (const value of [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff]) {
      for (const n of [1, 2, 3, 4, 5, 6]) {
        expect(rouletteWinnerIndex(digestStartingWith(value), n)).toBe(value % n);
      }
    }
  });

  it('gives each tied candidate a fair share of 60,000 draws', () => {
    const secret = 'fair-secret';
    const decidedAt = NOW;
    const round = 1;
    const members = [
      { key: 'm0', finished: true },
      { key: 'm1', finished: true },
    ];
    const total = 60_000;
    for (let n = 2; n <= 6; n += 1) {
      const candidates: DecideCandidate[] = Array.from({ length: n }, (_, i) => ({
        placeId: `p${i}`,
        position: i,
        score: 1 - i * 0.1,
      }));
      const swipes: DecideSwipe[] = members.flatMap((member) =>
        candidates.map((candidate) => ({
          memberKey: member.key,
          placeId: candidate.placeId,
          liked: true,
        })),
      );
      const wins = new Array<number>(n).fill(0);
      for (let i = 0; i < total; i += 1) {
        const decision = decide(
          {
            members,
            candidates,
            swipes,
            trigger: 'host_now',
            mealId: `m-${i}`,
            decidedAt,
            round,
            secret,
          },
          hmac,
        );
        if (decision.kind !== 'roulette') throw new Error('expected a roulette decision');
        wins[decision.winnerIndex] = wins[decision.winnerIndex]! + 1;
      }
      for (let i = 0; i < n; i += 1) {
        expect(Math.abs(wins[i]! / total - 1 / n)).toBeLessThanOrEqual(0.015);
      }
    }
  });

  it('redeals only while round < DECK_MAX_ROUNDS for all_finished with no likes', () => {
    const noLikes: DecideSwipe[] = [
      { memberKey: 'm0', placeId: 'p0', liked: false },
      { memberKey: 'm1', placeId: 'p0', liked: false },
      { memberKey: 'm0', placeId: 'p1', liked: false },
      { memberKey: 'm1', placeId: 'p1', liked: false },
      { memberKey: 'm0', placeId: 'p2', liked: false },
      { memberKey: 'm1', placeId: 'p2', liked: false },
    ];
    for (const round of [1, 2, 3, 4]) {
      const decision = decide(
        fixedInput({ trigger: 'all_finished', round, swipes: noLikes }),
        hmac,
      );
      if (round < DECK_MAX_ROUNDS) {
        expect(decision).toEqual({ kind: 'redeal', nextRound: round + 1 });
      } else {
        expect(decision).toEqual({ kind: 'fallback', placeId: 'p0' });
      }
    }
    // The boundary is exactly DECK_MAX_ROUNDS.
    expect(
      decide(
        fixedInput({ trigger: 'all_finished', round: DECK_MAX_ROUNDS - 1, swipes: noLikes }),
        hmac,
      ),
    ).toEqual({ kind: 'redeal', nextRound: DECK_MAX_ROUNDS });
    expect(
      decide(
        fixedInput({ trigger: 'all_finished', round: DECK_MAX_ROUNDS, swipes: noLikes }),
        hmac,
      ),
    ).toEqual({ kind: 'fallback', placeId: 'p0' });

    for (const trigger of ['host_now', 'deadline'] as const) {
      for (const round of [1, 2, 3, 4]) {
        expect(decide(fixedInput({ trigger, round, swipes: noLikes }), hmac)).toEqual({
          kind: 'fallback',
          placeId: 'p0',
        });
      }
    }
  });

  it('is unanimous only for all_finished; host_now with the same likes is most', () => {
    const swipes: DecideSwipe[] = [
      { memberKey: 'm0', placeId: 'p0', liked: true },
      { memberKey: 'm1', placeId: 'p0', liked: true },
    ];
    expect(decide(fixedInput({ trigger: 'all_finished', swipes }), hmac)).toEqual({
      kind: 'unanimous',
      placeId: 'p0',
    });
    expect(decide(fixedInput({ trigger: 'host_now', swipes }), hmac)).toEqual({
      kind: 'most',
      placeId: 'p0',
    });
    expect(decide(fixedInput({ trigger: 'deadline', swipes }), hmac)).toEqual({
      kind: 'most',
      placeId: 'p0',
    });
  });

  it('counts likes from unfinished members', () => {
    const members = [
      { key: 'm0', finished: true },
      { key: 'm1', finished: false },
    ];
    // Both like p0; only the unfinished member likes p1.
    const bothLikeP0: DecideSwipe[] = [
      { memberKey: 'm0', placeId: 'p0', liked: true },
      { memberKey: 'm1', placeId: 'p0', liked: true },
      { memberKey: 'm1', placeId: 'p1', liked: true },
    ];
    expect(decide(fixedInput({ members, trigger: 'host_now', swipes: bothLikeP0 }), hmac)).toEqual({
      kind: 'most',
      placeId: 'p0',
    });

    // The unfinished member's like creates the tie, so the draw is a roulette.
    const createsTie: DecideSwipe[] = [
      { memberKey: 'm0', placeId: 'p0', liked: true },
      { memberKey: 'm1', placeId: 'p1', liked: true },
    ];
    const decision = decide(fixedInput({ members, trigger: 'host_now', swipes: createsTie }), hmac);
    expect(decision.kind).toBe('roulette');
    if (decision.kind === 'roulette') {
      expect(decision.tied).toEqual(['p0', 'p1']);
    }
  });

  it('throws when there are no candidates', () => {
    expect(() => decide(fixedInput({ candidates: [] }), hmac)).toThrow();
  });
});
