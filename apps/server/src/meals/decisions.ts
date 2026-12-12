/**
 * The decision transitions: the swipe that completes a round, the host's
 * decide-now, the deadline job, the redeal and the auto-decide after a leave
 * (`rules.md` §8.2, §8.5, §8.9). Every decision commits only through
 * `commitDecision`/`commitRedeal`, which are compare-and-set on state + round.
 */
import {
  DECK_MAX_ROUNDS,
  MEAL_ERRORS,
  decide,
  shouldAutoDecide,
  type DecideCandidate,
  type DecideSwipe,
  type Decision,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { createRuntimeIds } from '../ids';
import { formatTaipeiHHMM, notify } from '../notifications/notify';
import type { MealDecision, MealSwipeOutput } from '@bitemap/shared';
import {
  bumpVersion,
  joinedHubKeys,
  joinedUserIds,
  mealStateError,
  readMeal,
  readVersion,
  type MealCaller,
  type MealRow,
  type MealRuntime,
} from './access';
import { scheduleMealSoonJob } from './jobs';
import {
  commitDecision,
  commitRedeal,
  readStoredDecision,
  type StoredDecision,
} from './decision-store';
import { deckOpened, ensureDeck, readCandidates } from './deck-service';
import { MealFanout } from './fanout';
import { nodeHmacSha256 } from './hmac';
import { fanoutSystemLine, insertSystemLine, memberRules } from './membership';

/** Demo scenario switch (`DEMO_SCENARIO=on`); overridable for tests. */
export function isDemoScenario(override?: boolean): boolean {
  return override ?? process.env.DEMO_SCENARIO === 'on';
}

/** The seeded meal whose demo roulette winner is pinned. */
export const DEMO_MEAL_TITLE = '午餐四人組';
/** The place pinned as the demo roulette winner. */
export const DEMO_WINNER_PLACE = '拉麵職人';

/**
 * B3: in the demo scenario, a roulette tie on the seeded lunch meal that
 * includes 拉麵職人 always lands on 拉麵職人. Only the winning index is
 * pinned; the tied set, timestamps and spin start stay exactly as `decide`
 * produced them, so the full clock-synced roulette strip still plays.
 */
export function pinDemoRouletteWinner(
  decision: Decision,
  mealTitle: string,
  placeNameOf: (placeId: string) => string | null,
  demo: boolean = isDemoScenario(),
): Decision {
  if (!demo || mealTitle !== DEMO_MEAL_TITLE || decision.kind !== 'roulette') return decision;
  const winnerIndex = decision.tied.findIndex(
    (placeId) => placeNameOf(placeId) === DEMO_WINNER_PLACE,
  );
  if (winnerIndex < 0) return decision;
  const placeId = decision.tied[winnerIndex];
  if (placeId === undefined) return decision;
  return { ...decision, placeId, winnerIndex };
}

/** The wire shape of a stored decision (§8.9). */
export function decisionView(stored: StoredDecision): MealDecision {
  return {
    kind: stored.kind,
    placeId: stored.placeId,
    decidedAt: stored.decidedAt,
    spinStartAt: stored.spinStartAt,
    roulette:
      stored.kind === 'roulette' ? { tied: [...stored.tied], winnerId: stored.placeId } : null,
  };
}

function placeName(rt: MealRuntime, placeId: string): string | null {
  const row = rt.h.sqlite.prepare('SELECT name FROM places WHERE id = ?').get(placeId) as
    { name: string } | undefined;
  return row?.name ?? null;
}

function storedSwipes(rt: MealRuntime, mealId: string, round: number): DecideSwipe[] {
  if (round > 1) {
    return (
      rt.h.sqlite
        .prepare(
          'SELECT member_key AS memberKey, place_id AS placeId, liked FROM meal_swipes WHERE meal_id = ? AND deck_round = ?',
        )
        .all(mealId, round) as Array<{ memberKey: string; placeId: string; liked: number }>
    ).map((row) => ({ ...row, liked: row.liked === 1 }));
  }
  return (
    rt.h.sqlite
      .prepare(
        `SELECT member_key AS memberKey, place_id AS placeId, 1 AS liked
           FROM meal_votes WHERE meal_id = ?`,
      )
      .all(mealId) as Array<{ memberKey: string; placeId: string; liked: number }>
  ).map((row) => ({ ...row, liked: row.liked === 1 }));
}

function candidateInputs(rt: MealRuntime, meal: MealRow): DecideCandidate[] {
  if (meal.deckRound > 1)
    return readCandidates(rt.h, meal.id, meal.deckRound).map(({ placeId, position, score }) => ({
      placeId,
      position,
      score,
    }));
  const options = rt.h.sqlite
    .prepare(
      'SELECT place_id AS placeId, position, score FROM meal_options WHERE meal_id = ? ORDER BY position',
    )
    .all(meal.id) as Array<{ placeId: string; position: number; score: number }>;
  return (options.length > 0 ? options : readCandidates(rt.h, meal.id, meal.deckRound)).map(
    (candidate) => ({
      placeId: candidate.placeId,
      position: candidate.position,
      score: candidate.score,
    }),
  );
}

function joinedDecisionMembers(
  rt: MealRuntime,
  mealId: string,
): Array<{ key: string; finished: boolean }> {
  return memberRules(rt.h, mealId)
    .filter((rule) => rule.status === 'joined')
    .map((rule) => ({ key: rule.key, finished: rule.finished }));
}

/** Queues the extra events of a final decision (§8.9). */
function queueDecisionExtras(
  rt: MealRuntime,
  meal: MealRow,
  stored: StoredDecision,
  fanout: MealFanout,
): void {
  const recipients = joinedHubKeys(rt.h, meal.id);
  fanout.addRecipients(recipients);
  const event = {
    type: 'meal.decided' as const,
    mealId: meal.id,
    kind: stored.kind,
    placeId: stored.placeId,
    ...(stored.kind === 'roulette' && stored.spinStartAt !== null
      ? {
          roulette: {
            placeIds: [...stored.tied],
            winnerId: stored.placeId,
            spinStartAt: stored.spinStartAt,
          },
        }
      : {}),
  };
  for (const key of recipients) fanout.push(key, event);

  const name = placeName(rt, stored.placeId);
  const now = Math.trunc(rt.clock.now());
  if (name !== null) {
    const line = insertSystemLine(rt.h, createRuntimeIds(rt.clock), meal.id, `就吃 ${name}！`, now);
    if (line !== null) fanoutSystemLine(fanout, rt.h, line);
  }

  const hhmm = formatTaipeiHHMM(meal.meetAt);
  const body = `就吃 ${name ?? ''}！${hhmm} ${meal.meetLabel}集合`;
  for (const userId of joinedUserIds(rt.h, meal.id)) {
    void notify(
      {
        h: rt.h,
        hub: rt.hub,
        clock: rt.clock,
        push: rt.push ?? null,
        mockWorld: rt.mockWorld,
      },
      {
        userId,
        kind: 'meal.decided',
        refType: 'meal',
        refId: meal.id,
        body,
      },
    );
  }

  scheduleMealSoonJob(rt.jobs, meal.id, meal.meetAt, now);
}

export interface DecisionRun {
  /** Null only for a redeal, which has no decision row. */
  stored: StoredDecision | null;
  version: number;
  fanout: MealFanout;
}

/** Runs the pure decision for the current round and publishes it. */
export function runDecision(
  rt: MealRuntime,
  meal: MealRow,
  trigger: 'all_finished' | 'host_now' | 'deadline',
): DecisionRun | null {
  const round = meal.deckRound;
  const candidates = candidateInputs(rt, meal);
  if (candidates.length === 0) return null;
  const now = Math.trunc(rt.clock.now());
  const rawDecision: Decision = decide(
    {
      members: joinedDecisionMembers(rt, meal.id),
      candidates,
      swipes: storedSwipes(rt, meal.id, round),
      trigger,
      mealId: meal.id,
      decidedAt: now,
      round,
      secret: rt.keys.roulette.toString('hex'),
    },
    nodeHmacSha256,
  );
  const decision = pinDemoRouletteWinner(rawDecision, meal.title, (placeId) =>
    placeName(rt, placeId),
  );

  if (decision.kind === 'redeal') {
    const result = commitRedeal(rt.h, { mealId: meal.id, expectedRound: round, now });
    if (!result.committed) return null;
    const version = readVersion(rt.h, meal.id);
    const fanout = new MealFanout(meal.id);
    fanout.addRecipients(joinedHubKeys(rt.h, meal.id));
    return { stored: null, version, fanout };
  }

  const result = commitDecision(rt.h, {
    mealId: meal.id,
    expectedRound: round,
    decision,
    decidedAt: now,
  });
  if (!result.committed || result.decision === null) return null;
  const version = readVersion(rt.h, meal.id);
  const fanout = new MealFanout(meal.id);
  queueDecisionExtras(rt, meal, result.decision, fanout);
  return { stored: result.decision, version, fanout };
}

/** Cancels a meal whose pool stayed empty after widening (§8.9). */
export function cancelEmptyPool(
  rt: MealRuntime,
  meal: MealRow,
): { version: number; fanout: MealFanout } {
  const now = Math.trunc(rt.clock.now());
  rt.h.sqlite
    .prepare(`UPDATE meals SET state = 'cancelled', updated_at = ? WHERE id = ?`)
    .run(now, meal.id);
  const version = bumpVersion(rt.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(rt.h, meal.id));
  const line = insertSystemLine(
    rt.h,
    createRuntimeIds(rt.clock),
    meal.id,
    '附近找不到符合的店，飯局取消了',
    now,
  );
  if (line !== null) fanoutSystemLine(fanout, rt.h, line);
  return { version, fanout };
}

/**
 * After a swipe or a leave: re-read the joined members in the same
 * synchronous section and decide when everyone finished (§8.9).
 */
export function maybeAutoDecide(rt: MealRuntime, mealId: string): DecisionRun | null {
  const meal = readMeal(rt.h, mealId);
  if (meal === undefined || meal.state !== 'choosing') return null;
  const rules = memberRules(rt.h, mealId);
  if (!shouldAutoDecide(rules)) return null;
  ensureDeck(rt.h, () => Math.trunc(rt.clock.now()), meal);
  if (!deckOpened(rt.h, mealId, meal.deckRound)) {
    const cancelled = cancelEmptyPool(rt, meal);
    return { ...cancelled, stored: null };
  }
  const run = runDecision(rt, meal, 'all_finished');
  if (run === null) return null;
  return run;
}

/** The stored decision as the swipe response wants it. */
function swipeDecision(stored: StoredDecision | null): MealDecision | null {
  return stored === null ? null : decisionView(stored);
}

/** §8.9 swipe: current-round candidates only, `choosing` only. */
export function swipeMeal(
  rt: MealRuntime,
  caller: MealCaller,
  meal: MealRow,
  placeId: string,
  liked: boolean,
): MealSwipeOutput {
  if (meal.state !== 'choosing') mealStateError(MEAL_ERRORS.MEAL_STATE);
  const round = meal.deckRound;
  const candidates = readCandidates(rt.h, meal.id, round);
  const candidate = candidates.find((entry) => entry.placeId === placeId);
  if (candidate === undefined) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: MEAL_ERRORS.MEAL_NOT_CANDIDATE });
  }
  const now = Math.trunc(rt.clock.now());
  let swiped = 0;
  let done = false;
  rt.h.sqlite.transaction(() => {
    const option = rt.h.sqlite
      .prepare('SELECT 1 FROM meal_options WHERE meal_id = ? AND place_id = ?')
      .get(meal.id, placeId);
    if (option === undefined) {
      const position = (
        rt.h.sqlite
          .prepare(
            'SELECT COALESCE(MAX(position), -1) + 1 AS n FROM meal_options WHERE meal_id = ?',
          )
          .get(meal.id) as { n: number }
      ).n;
      const score = candidates.find((entry) => entry.placeId === placeId)?.score ?? 0;
      rt.h.sqlite
        .prepare(
          'INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(meal.id, placeId, position, score, caller.memberKey, now);
    }
    rt.h.sqlite
      .prepare(
        `INSERT INTO meal_swipes
           (meal_id, deck_round, member_key, place_id, liked, at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(meal_id, deck_round, member_key, place_id)
         DO UPDATE SET liked = excluded.liked, at = excluded.at`,
      )
      .run(meal.id, round, caller.memberKey, placeId, liked ? 1 : 0, now, now);
    const row = rt.h.sqlite
      .prepare(
        'SELECT COUNT(*) AS n FROM meal_swipes WHERE meal_id = ? AND deck_round = ? AND member_key = ?',
      )
      .get(meal.id, round, caller.memberKey) as { n: number };
    swiped = row.n;
    done = swiped >= candidates.length;
    if (done) {
      rt.h.sqlite
        .prepare(
          'UPDATE meal_members SET swipe_done_at = COALESCE(swipe_done_at, ?) WHERE meal_id = ? AND member_key = ?',
        )
        .run(now, meal.id, caller.memberKey);
    }
    if (liked) {
      rt.h.sqlite
        .prepare(
          'INSERT INTO meal_votes (meal_id, member_key, place_id, voted_at, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(meal_id, member_key, place_id) DO UPDATE SET voted_at = excluded.voted_at',
        )
        .run(meal.id, caller.memberKey, placeId, now, now);
    } else {
      rt.h.sqlite
        .prepare('DELETE FROM meal_votes WHERE meal_id = ? AND member_key = ? AND place_id = ?')
        .run(meal.id, caller.memberKey, placeId);
    }
  })();

  const outcome = maybeAutoDecide(rt, meal.id);
  if (outcome !== null) {
    outcome.fanout.publish(rt.hub, outcome.version);
    return { swiped, done, decision: swipeDecision(outcome.stored) };
  }

  const version = bumpVersion(rt.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(rt.h, meal.id));
  fanout.publish(rt.hub, version);
  return { swiped, done, decision: null };
}

export interface DecideNowResult {
  stored: StoredDecision | null;
  cancelled: boolean;
}

/** §8.9 `decideNow`: the host's `host_now`, or the stored decision on a repeat. */
export function decideNow(rt: MealRuntime, meal: MealRow): DecideNowResult {
  if (meal.state !== 'choosing') {
    const stored = readStoredDecision(rt.h, meal.id);
    if (stored !== null) return { stored, cancelled: false };
    mealStateError(MEAL_ERRORS.MEAL_STATE);
  }
  const current = readMeal(rt.h, meal.id);
  if (current === undefined) return { stored: null, cancelled: true };
  ensureDeck(rt.h, () => Math.trunc(rt.clock.now()), current);
  if (!deckOpened(rt.h, meal.id, current.deckRound)) {
    const cancelled = cancelEmptyPool(rt, current);
    cancelled.fanout.publish(rt.hub, cancelled.version);
    return { stored: null, cancelled: true };
  }
  const run = runDecision(rt, current, 'host_now');
  if (run === null) {
    return { stored: readStoredDecision(rt.h, meal.id), cancelled: false };
  }
  run.fanout.publish(rt.hub, run.version);
  return { stored: run.stored, cancelled: false };
}

/** §8.9 host redeal: choosing, current round generated, below the cap. */
export function redealMeal(rt: MealRuntime, meal: MealRow): number {
  if (meal.state !== 'choosing') mealStateError(MEAL_ERRORS.MEAL_STATE);
  const round = meal.deckRound;
  if (!deckOpened(rt.h, meal.id, round)) mealStateError(MEAL_ERRORS.MEAL_STATE);
  if (round >= DECK_MAX_ROUNDS) {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_REDEAL_CAP });
  }
  const now = Math.trunc(rt.clock.now());
  const result = commitRedeal(rt.h, { mealId: meal.id, expectedRound: round, now });
  if (!result.committed) mealStateError(MEAL_ERRORS.MEAL_STATE);
  const version = readVersion(rt.h, meal.id);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(rt.h, meal.id));
  fanout.publish(rt.hub, version);
  return result.round;
}

// ---------------------------------------------------------------------------
// Job handlers (§8.9)
// ---------------------------------------------------------------------------

/** `meal.deadline` at `meet_at`: a choosing meal decides with `deadline`. */
export function deadlineJob(rt: MealRuntime, mealId: string): void {
  const meal = readMeal(rt.h, mealId);
  if (meal === undefined || meal.state !== 'choosing') return;
  ensureDeck(rt.h, () => Math.trunc(rt.clock.now()), meal);
  const fresh = readMeal(rt.h, mealId);
  if (fresh === undefined || fresh.state !== 'choosing') return;
  if (!deckOpened(rt.h, mealId, fresh.deckRound)) {
    const cancelled = cancelEmptyPool(rt, fresh);
    cancelled.fanout.publish(rt.hub, cancelled.version);
    return;
  }
  const run = runDecision(rt, fresh, 'deadline');
  if (run !== null) run.fanout.publish(rt.hub, run.version);
}

/** `meal.window_close` at `meet_at + 90 min`: a decided meal expires. */
export function windowCloseJob(rt: MealRuntime, mealId: string): void {
  const meal = readMeal(rt.h, mealId);
  if (meal === undefined || meal.state !== 'decided') return;
  const now = Math.trunc(rt.clock.now());
  rt.h.sqlite
    .prepare(`UPDATE meals SET state = 'expired', updated_at = ? WHERE id = ?`)
    .run(now, meal.id);
  const version = bumpVersion(rt.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(rt.h, meal.id));
  fanout.publish(rt.hub, version);
}

/** `meal.invites_expire` at `meet_at`: pending invites expire. */
export function invitesExpireJob(rt: MealRuntime, mealId: string): void {
  const now = Math.trunc(rt.clock.now());
  const pending = rt.h.sqlite
    .prepare(
      `SELECT id, to_user_id AS userId FROM meal_invites
        WHERE meal_id = ? AND status = 'pending'`,
    )
    .all(mealId) as Array<{ id: string; userId: string }>;
  if (pending.length === 0) return;
  rt.h.sqlite
    .prepare(
      `UPDATE meal_invites SET status = 'expired', responded_at = ?
        WHERE meal_id = ? AND status = 'pending'`,
    )
    .run(now, mealId);
  const version = bumpVersion(rt.h, mealId, now);
  const fanout = new MealFanout(mealId);
  fanout.addRecipients(joinedHubKeys(rt.h, mealId));
  for (const invite of pending) {
    fanout.push(invite.userId, { type: 'invite', inviteId: invite.id, mealId });
  }
  fanout.publish(rt.hub, version);
}

/** 30-min-before-meeting reminder job (`rules.md` §19). */
export function mealSoonJob(rt: MealRuntime, mealId: string, expectedMeetAt: number): void {
  const meal = readMeal(rt.h, mealId);
  if (meal === undefined || meal.state !== 'decided' || meal.meetAt !== expectedMeetAt) return;
  const body = `${formatTaipeiHHMM(meal.meetAt)} 要集合囉 · ${meal.meetLabel}`;
  for (const userId of joinedUserIds(rt.h, mealId)) {
    void notify(
      {
        h: rt.h,
        hub: rt.hub,
        clock: rt.clock,
        push: rt.push ?? null,
        mockWorld: rt.mockWorld,
      },
      {
        userId,
        kind: 'meal.soon',
        refType: 'meal',
        refId: meal.id,
        body,
      },
    );
  }
}
