/**
 * Mock driver meal reactions (`rules.md` §20.3):
 * - Invite → join (`mealJoin:<inviteId>`)
 * - Open-table approval (`tableApprove:<mealId>:<memberKey>`)
 * - Persona deck swipes (`mealDeck:<mealId>:<round>:<personaUserId>`)
 * - Meal-chat reply (`mealChat:<mealId>:<userId>`)
 */
import {
  MOCK_APPROVAL_MAX_MS,
  MOCK_APPROVAL_MIN_MS,
  MOCK_DECK_FINISH_MAX_MS,
  MOCK_DECK_FINISH_MIN_MS,
  MOCK_DM_REPLY_MAX_MS,
  MOCK_DM_REPLY_MIN_MS,
  MOCK_REACTION_MAX_MS,
  MOCK_REACTION_MIN_MS,
  type Clock,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { DbHandle } from '../../db';
import { createRuntimeIds } from '../../ids';
import { mealRefOf } from '../../meals/refs';
import type { deriveAppKeys } from '../../secrets';
import type { appRouter } from '../../trpc/root';
import { hashString } from './movement';

export interface PersonaDeckCandidate {
  placeId: string;
  position: number;
  cuisine: string;
  score: number;
}

/** Places a persona likes in one deck round (`rules.md` §20.3). */
export function personaDeckLikes(
  candidates: readonly PersonaDeckCandidate[],
  tasteCuisines: ReadonlySet<string>,
): Set<string> {
  const n = candidates.length;
  if (n === 0) return new Set();
  const rank = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.position - b.position;
  });
  const liked = new Set<string>();
  for (const c of rank) {
    if (tasteCuisines.has(c.cuisine)) liked.add(c.placeId);
  }
  const topCount = Math.ceil(n / 2);
  for (let i = 0; i < topCount; i += 1) {
    const item = rank[i];
    if (item !== undefined) liked.add(item.placeId);
  }
  if (n >= 2 && liked.size === n) {
    const last = rank[n - 1];
    if (last !== undefined) liked.delete(last.placeId);
  }
  return liked;
}

/** Demo scenario switch (`DEMO_SCENARIO=on`); overridable for tests. */
export function isDemoScenario(override?: boolean): boolean {
  return override ?? process.env.DEMO_SCENARIO === 'on';
}

/** The seeded meal whose chat gets the fast demo replies (B6). */
export const DEMO_MEAL_TITLE = '午餐四人組';
/** The demo replier inside that meal. */
export const DEMO_REPLIER_NAME = '阿哲';
/** Deterministic demo meal-chat delay: 1.8 s, inside the 1.5–2 s window. */
export const DEMO_MEAL_CHAT_DELAY_MS = 1_800;

/** Context-aware demo replies for the lunch meal's group chat (B6). */
export const DEMO_MEAL_CHAT_ROTATE_REPLIES: readonly string[] = [
  '收到！位子已經佔好了，快過來～',
  '沒問題～店裡現在不用排隊！',
  '好喔！我先幫你拿餐具和水～',
] as const;

/** Picks the demo reply for one human message; rotation is keyed per message. */
export function demoMealChatReply(prompt: string, key: string): string {
  if (prompt.includes('幫我點')) return '收到！我已經先幫大家點好豚骨拉麵了，快來～';
  if (prompt.includes('在門口')) return '太好了！我就在靠窗那桌，直接進來～';
  if (prompt.includes('5 分') || prompt.includes('五分')) return '沒問題慢慢來，我先幫你留位子！';
  return (
    DEMO_MEAL_CHAT_ROTATE_REPLIES[hashString(key) % DEMO_MEAL_CHAT_ROTATE_REPLIES.length] ??
    DEMO_MEAL_CHAT_ROTATE_REPLIES[0]!
  );
}

/** Canned meal-chat replies: the persona lines of v5's meal-chat screen. */
export const MEAL_CHAT_REPLIES: readonly string[] = [
  '我先去佔位子',
  '幫我點一碗豚骨',
  '我在路上，五分鐘',
  '我想吃咖哩',
] as const;

export interface MealJoinPayload {
  kind: 'mealJoin';
  key: string;
  mealId: string;
  inviteId: string;
  personaId: string;
  clockSpeed: 1 | 16;
}

export interface TableApprovePayload {
  kind: 'tableApprove';
  key: string;
  mealId: string;
  memberKey: string;
  personaId: string;
  clockSpeed: 1 | 16;
}

export interface MealDeckPayload {
  kind: 'mealDeck';
  key: string;
  mealId: string;
  round: number;
  personaId: string;
  clockSpeed: 1 | 16;
}

export interface MealChatPayload {
  kind: 'mealChat';
  key: string;
  mealId: string;
  conversationId: string;
  userId: string;
  personaId: string;
  clockSpeed: 1 | 16;
  /** The human message being answered; demo (B6) jobs only. */
  prompt?: string;
}

export type MealReactPayload =
  MealJoinPayload | TableApprovePayload | MealDeckPayload | MealChatPayload;

export const MEAL_DELAY_RANGES: Record<MealReactPayload['kind'], readonly [number, number]> = {
  mealJoin: [MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS],
  tableApprove: [MOCK_APPROVAL_MIN_MS, MOCK_APPROVAL_MAX_MS],
  mealDeck: [MOCK_DECK_FINISH_MIN_MS, MOCK_DECK_FINISH_MAX_MS],
  mealChat: [MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS],
};

type DbRow = Record<string, unknown>;
type RouterCaller = ReturnType<typeof appRouter.createCaller>;

function textOf(row: DbRow, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function numberOf(row: DbRow, key: string): number {
  const value = row[key];
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clockSpeedOf(row: DbRow, key: string): 1 | 16 {
  return numberOf(row, key) === 16 ? 16 : 1;
}

function isExpectedMealError(error: unknown): boolean {
  if (!(error instanceof TRPCError)) return false;
  return (
    error.code === 'NOT_FOUND' ||
    error.code === 'CONFLICT' ||
    error.code === 'BAD_REQUEST' ||
    error.code === 'FORBIDDEN'
  );
}

export interface MealScanDeps {
  h: DbHandle;
  now: number;
  enqueue: (payload: MealReactPayload, triggerAt: number) => void;
}

export function scanMealTriggers(deps: MealScanDeps): void {
  scanMealJoinTriggers(deps);
  scanTableApproveTriggers(deps);
  scanMealDeckTriggers(deps);
  scanMealChatTriggers(deps);
}

function scanMealJoinTriggers({ h, enqueue }: MealScanDeps): void {
  const rows = h.sqlite
    .prepare(
      `SELECT mi.id AS invite_id, mi.meal_id AS meal_id, mi.to_user_id AS persona_id,
              mi.created_at AS created_at, p.clock_speed AS clock_speed
         FROM meal_invites mi
         JOIN meals m ON m.id = mi.meal_id AND m.state IN ('choosing', 'decided')
         JOIN users tu ON tu.id = mi.to_user_id AND tu.is_mock = 1
         JOIN mock_personas mp ON mp.user_id = mi.to_user_id
         JOIN users su ON su.id = mi.from_user_id AND su.is_mock = 0
         JOIN profiles p ON p.user_id = mi.from_user_id AND p.mock_visible = 1
        WHERE mi.status = 'pending'`,
    )
    .all() as DbRow[];
  for (const row of rows) {
    const inviteId = textOf(row, 'invite_id');
    enqueue(
      {
        kind: 'mealJoin',
        key: `mealJoin:${inviteId}`,
        mealId: textOf(row, 'meal_id'),
        inviteId,
        personaId: textOf(row, 'persona_id'),
        clockSpeed: clockSpeedOf(row, 'clock_speed'),
      },
      numberOf(row, 'created_at'),
    );
  }
}

function scanTableApproveTriggers({ h, enqueue }: MealScanDeps): void {
  const rows = h.sqlite
    .prepare(
      `SELECT mm.meal_id AS meal_id, mm.member_key AS member_key,
              mm.created_at AS created_at, m.host_user_id AS persona_id,
              p.clock_speed AS clock_speed
         FROM meal_members mm
         JOIN meals m ON m.id = mm.meal_id
           AND m.open_to_nearby = 1
           AND m.state IN ('choosing', 'decided')
         JOIN users hu ON hu.id = m.host_user_id AND hu.is_mock = 1
         JOIN mock_personas mp ON mp.user_id = m.host_user_id
         JOIN users ru ON ru.id = mm.user_id AND ru.is_mock = 0
         JOIN profiles p ON p.user_id = mm.user_id AND p.mock_visible = 1
        WHERE mm.status = 'requested'`,
    )
    .all() as DbRow[];
  for (const row of rows) {
    const mealId = textOf(row, 'meal_id');
    const memberKey = textOf(row, 'member_key');
    enqueue(
      {
        kind: 'tableApprove',
        key: `tableApprove:${mealId}:${memberKey}`,
        mealId,
        memberKey,
        personaId: textOf(row, 'persona_id'),
        clockSpeed: clockSpeedOf(row, 'clock_speed'),
      },
      numberOf(row, 'created_at'),
    );
  }
}

function scanMealDeckTriggers({ h, enqueue }: MealScanDeps): void {
  const rows = h.sqlite
    .prepare(
      `SELECT m.id AS meal_id,
              m.deck_round AS deck_round,
              mm.user_id AS persona_id,
              COALESCE(mm.joined_at, mm.created_at) AS joined_at,
              (SELECT MIN(mc.created_at)
                 FROM meal_candidates mc
                WHERE mc.meal_id = m.id AND mc.deck_round = m.deck_round) AS dealt_at,
              (SELECT COUNT(*)
                 FROM meal_candidates mc
                WHERE mc.meal_id = m.id AND mc.deck_round = m.deck_round) AS cand_count,
              (SELECT COUNT(*)
                 FROM meal_swipes ms
                WHERE ms.meal_id = m.id
                  AND ms.deck_round = m.deck_round
                  AND ms.member_key = mm.member_key) AS swipe_count,
              (SELECT MAX(p.clock_speed)
                 FROM meal_members rm
                 JOIN users ru ON ru.id = rm.user_id AND ru.is_mock = 0
                 JOIN profiles p ON p.user_id = ru.id AND p.mock_visible = 1
                WHERE rm.meal_id = m.id AND rm.status = 'joined') AS clock_speed
         FROM meals m
         JOIN meal_members mm ON mm.meal_id = m.id AND mm.status = 'joined'
         JOIN users mu ON mu.id = mm.user_id AND mu.is_mock = 1
         JOIN mock_personas mp ON mp.user_id = mu.id
        WHERE m.state = 'choosing' AND m.mode = 'swipe'`,
    )
    .all() as DbRow[];
  for (const row of rows) {
    const candCount = numberOf(row, 'cand_count');
    const swipeCount = numberOf(row, 'swipe_count');
    const rawSpeed = row['clock_speed'];
    if (candCount <= 0 || swipeCount >= candCount || rawSpeed === null || rawSpeed === undefined) {
      continue;
    }
    const mealId = textOf(row, 'meal_id');
    const round = numberOf(row, 'deck_round');
    const personaId = textOf(row, 'persona_id');
    const triggerAt = Math.max(numberOf(row, 'dealt_at'), numberOf(row, 'joined_at'));
    enqueue(
      {
        kind: 'mealDeck',
        key: `mealDeck:${mealId}:${round}:${personaId}`,
        mealId,
        round,
        personaId,
        clockSpeed: clockSpeedOf(row, 'clock_speed'),
      },
      triggerAt,
    );
  }
}

/**
 * B6 demo scan: in `午餐四人組`, every human message gets its own fast
 * 阿哲 reply. The job key carries the answered message id, so the driver's
 * key dedupe blocks re-sends for the same message but never caps later
 * turns; mock senders are excluded, so replies never trigger more replies.
 */
function scanDemoMealChatTriggers(deps: MealScanDeps): void {
  const { h, enqueue } = deps;
  const rows = h.sqlite
    .prepare(
      `SELECT m.id AS meal_id,
              c.id AS conversation_id,
              su.id AS user_id,
              msg.id AS message_id,
              msg.body AS body,
              msg.created_at AS created_at,
              p.clock_speed AS clock_speed,
              az.id AS persona_id
         FROM conversations c
         JOIN meals m ON m.id = c.meal_id AND m.state IN ('choosing', 'decided')
           AND m.title = ?
         JOIN messages msg ON msg.conversation_id = c.id AND msg.kind = 'text'
         JOIN users su ON msg.sender_key = ('u:' || su.id) AND su.is_mock = 0
         JOIN profiles p ON p.user_id = su.id AND p.mock_visible = 1
         JOIN meal_members mm ON mm.meal_id = m.id AND mm.status = 'joined'
         JOIN users az ON az.id = mm.user_id AND az.is_mock = 1
         JOIN mock_personas mp ON mp.user_id = az.id
         JOIN profiles azp ON azp.user_id = az.id AND azp.display_name = ?
        WHERE c.kind = 'meal'`,
    )
    .all(DEMO_MEAL_TITLE, DEMO_REPLIER_NAME) as DbRow[];
  const latest = new Map<string, DbRow>();
  for (const row of rows) {
    const group = `${textOf(row, 'meal_id')}:${textOf(row, 'conversation_id')}:${textOf(row, 'user_id')}`;
    const held = latest.get(group);
    if (
      held === undefined ||
      numberOf(row, 'created_at') > numberOf(held, 'created_at') ||
      (numberOf(row, 'created_at') === numberOf(held, 'created_at') &&
        textOf(row, 'message_id') > textOf(held, 'message_id'))
    ) {
      latest.set(group, row);
    }
  }
  for (const row of latest.values()) {
    const mealId = textOf(row, 'meal_id');
    const userId = textOf(row, 'user_id');
    const messageId = textOf(row, 'message_id');
    if (mealId === '' || userId === '' || messageId === '') continue;
    enqueue(
      {
        kind: 'mealChat',
        key: `mealChat:${mealId}:${userId}:${messageId}`,
        mealId,
        conversationId: textOf(row, 'conversation_id'),
        userId,
        personaId: textOf(row, 'persona_id'),
        clockSpeed: clockSpeedOf(row, 'clock_speed'),
        prompt: textOf(row, 'body'),
      },
      numberOf(row, 'created_at'),
    );
  }
}

function scanMealChatTriggers(deps: MealScanDeps): void {
  const { h, enqueue } = deps;
  const demo = isDemoScenario();
  if (demo) scanDemoMealChatTriggers(deps);
  const rows = h.sqlite
    .prepare(
      `SELECT m.id AS meal_id,
              c.id AS conversation_id,
              su.id AS user_id,
              MIN(msg.created_at) AS first_at,
              MAX(p.clock_speed) AS clock_speed,
              m.title AS title,
              (SELECT mm.user_id
                 FROM meal_members mm
                 JOIN users mu ON mu.id = mm.user_id AND mu.is_mock = 1
                 JOIN mock_personas mp ON mp.user_id = mu.id
                WHERE mm.meal_id = m.id AND mm.status = 'joined'
                ORDER BY COALESCE(mm.joined_at, mm.created_at) ASC, mm.member_key ASC
                LIMIT 1) AS persona_id
         FROM conversations c
         JOIN meals m ON m.id = c.meal_id AND m.state IN ('choosing', 'decided')
         JOIN messages msg ON msg.conversation_id = c.id AND msg.kind = 'text'
         JOIN users su ON msg.sender_key = ('u:' || su.id) AND su.is_mock = 0
         JOIN profiles p ON p.user_id = su.id AND p.mock_visible = 1
        WHERE c.kind = 'meal'
        GROUP BY m.id, c.id, su.id`,
    )
    .all() as DbRow[];
  for (const row of rows) {
    // The demo scan owns the lunch meal in demo mode; never double-reply.
    if (demo && textOf(row, 'title') === DEMO_MEAL_TITLE) continue;
    const personaId = textOf(row, 'persona_id');
    if (personaId === '') continue;
    const mealId = textOf(row, 'meal_id');
    const userId = textOf(row, 'user_id');
    enqueue(
      {
        kind: 'mealChat',
        key: `mealChat:${mealId}:${userId}`,
        mealId,
        conversationId: textOf(row, 'conversation_id'),
        userId,
        personaId,
        clockSpeed: clockSpeedOf(row, 'clock_speed'),
      },
      numberOf(row, 'first_at'),
    );
  }
}

export interface MealExecDeps {
  h: DbHandle;
  clock: Clock;
  keys: ReturnType<typeof deriveAppKeys>;
  callerFor: (personaId: string) => RouterCaller;
}

export async function executeMealJob(payload: MealReactPayload, deps: MealExecDeps): Promise<void> {
  const { h, clock, keys, callerFor } = deps;
  const caller = callerFor(payload.personaId);

  if (payload.kind === 'mealJoin') {
    try {
      await caller.meals.respondInvite({ inviteId: payload.inviteId, action: 'accept' });
    } catch (error) {
      if (isExpectedMealError(error)) return;
      throw error;
    }
    return;
  }

  if (payload.kind === 'tableApprove') {
    const ref = mealRefOf(keys.mealRef, payload.mealId, payload.memberKey);
    try {
      await caller.meals.approveJoin({ id: payload.mealId, ref, approve: true });
    } catch (error) {
      if (isExpectedMealError(error)) return;
      throw error;
    }
    return;
  }

  if (payload.kind === 'mealDeck') {
    const meal = h.sqlite
      .prepare('SELECT state, deck_round FROM meals WHERE id = ?')
      .get(payload.mealId) as DbRow | undefined;
    if (
      meal === undefined ||
      textOf(meal, 'state') !== 'choosing' ||
      numberOf(meal, 'deck_round') !== payload.round
    ) {
      return;
    }
    const candidates: PersonaDeckCandidate[] = (
      h.sqlite
        .prepare(
          `SELECT mc.place_id AS place_id, mc.position AS position,
                  p.category AS cuisine, mc.score AS score
             FROM meal_candidates mc
             JOIN places p ON p.id = mc.place_id
            WHERE mc.meal_id = ? AND mc.deck_round = ?
            ORDER BY mc.position ASC`,
        )
        .all(payload.mealId, payload.round) as DbRow[]
    ).map((r) => ({
      placeId: textOf(r, 'place_id'),
      position: numberOf(r, 'position'),
      cuisine: textOf(r, 'cuisine'),
      score: numberOf(r, 'score'),
    }));
    if (candidates.length === 0) return;

    const tasteTags = new Set(
      (
        h.sqlite
          .prepare('SELECT tag_key FROM profile_taste_tags WHERE user_id = ?')
          .all(payload.personaId) as DbRow[]
      ).map((r) => textOf(r, 'tag_key')),
    );
    const liked = personaDeckLikes(candidates, tasteTags);

    const alreadySwiped = new Set(
      (
        h.sqlite
          .prepare(
            `SELECT place_id FROM meal_swipes
              WHERE meal_id = ? AND deck_round = ? AND member_key = ?`,
          )
          .all(payload.mealId, payload.round, `u:${payload.personaId}`) as DbRow[]
      ).map((r) => textOf(r, 'place_id')),
    );

    for (const candidate of candidates) {
      if (alreadySwiped.has(candidate.placeId)) continue;
      try {
        await caller.meals.swipe({
          id: payload.mealId,
          placeId: candidate.placeId,
          liked: liked.has(candidate.placeId),
        });
      } catch (error) {
        if (isExpectedMealError(error)) return;
        throw error;
      }
    }
    return;
  }

  // mealChat
  const meal = h.sqlite.prepare('SELECT state FROM meals WHERE id = ?').get(payload.mealId) as
    DbRow | undefined;
  if (meal === undefined) return;
  const state = textOf(meal, 'state');
  if (state !== 'choosing' && state !== 'decided') return;
  const body =
    payload.prompt !== undefined && isDemoScenario()
      ? demoMealChatReply(payload.prompt, payload.key)
      : (MEAL_CHAT_REPLIES[hashString(payload.key) % MEAL_CHAT_REPLIES.length] ??
        MEAL_CHAT_REPLIES[0]!);
  try {
    await caller.conversations.send({
      conversationId: payload.conversationId,
      body,
      clientId: createRuntimeIds(clock).next(),
    });
  } catch (error) {
    if (isExpectedMealError(error)) return;
    throw error;
  }
}
