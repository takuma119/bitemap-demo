/**
 * Guest links and the public guest procedures (§8.7, §8.9): a 24-byte token
 * (sha256 stored) per call, preview, and joining either anonymously as a
 * `g:<id>` guest or as the signed-in user.
 */
import {
  COLOUR_KEYS,
  GUEST_LINK_TTL_AFTER_MEET_MS,
  MEAL_ERRORS,
  SPECIES_KEYS,
  type GuestJoinOutput,
  type GuestPreviewOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { createHash } from 'node:crypto';

import { GUEST_COOKIE, newGuestToken } from '../auth/guest';
import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import { isBlockedEitherWay } from '../social/relations';
import type { Context } from '../trpc/context';
import {
  bumpVersion,
  joinedHubKeys,
  joinedMemberKeys,
  mealCaller,
  type LoadedMeal,
  type MealRow,
} from './access';
import { MealFanout } from './fanout';
import { fanoutSystemLine, insertSystemLine, joinMember, memberDisplayName } from './membership';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface LinkMeal {
  meal: MealRow;
  expiresAt: number;
}

function loadLink(h: DbHandle, token: string, now: number): LinkMeal | null {
  const row = h.sqlite
    .prepare(
      `SELECT ml.expires_at AS expiresAt, m.*
         FROM meal_links ml
         JOIN meals m ON m.id = ml.meal_id
        WHERE ml.token_hash = ?`,
    )
    .get(hashToken(token)) as (Record<string, unknown> & { expiresAt: number }) | undefined;
  if (row === undefined) return null;
  if (now >= row.expiresAt) return null;
  if (row['state'] !== 'choosing' && row['state'] !== 'decided') return null;
  return { meal: mealFromRaw(row), expiresAt: row.expiresAt };
}

function mealFromRaw(raw: Record<string, unknown>): MealRow {
  return {
    id: raw['id'] as string,
    hostUserId: raw['host_user_id'] as string,
    title: raw['title'] as string,
    meetAt: raw['meet_at'] as number,
    meetLat: raw['meet_lat'] as number,
    meetLng: raw['meet_lng'] as number,
    meetLabel: raw['meet_label'] as string,
    meetSpotId: (raw['meet_spot_id'] as string | null) ?? null,
    mode: raw['mode'] as MealRow['mode'],
    placeId: (raw['place_id'] as string | null) ?? null,
    state: raw['state'] as MealRow['state'],
    budgetMax: (raw['budget_max'] as number | null) ?? null,
    openToNearby: raw['open_to_nearby'] === 1,
    approvalRequired: raw['approval_required'] === 1,
    womenOnly: raw['women_only'] === 1,
    sameSchoolOnly: raw['same_school_only'] === 1,
    capacity: raw['capacity'] as number,
    deckRound: raw['deck_round'] as number,
    decidedAt: (raw['decided_at'] as number | null) ?? null,
    decisionKind: (raw['decision_kind'] as MealRow['decisionKind']) ?? null,
    rouletteSeed: (raw['roulette_seed'] as string | null) ?? null,
    spinStartAt: (raw['spin_start_at'] as number | null) ?? null,
    doneAt: (raw['done_at'] as number | null) ?? null,
    isMock: raw['is_mock'] === 1,
    updatedAt: raw['updated_at'] as number,
    version: raw['version'] as number,
    createdAt: raw['created_at'] as number,
  };
}

function invalidLink(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: MEAL_ERRORS.GUEST_LINK_INVALID });
}

function joinedMemberNames(h: DbHandle, mealId: string): string[] {
  return joinedMemberKeys(h, mealId).map((key) => memberDisplayName(h, key));
}

/** `meals.createInviteLink` (§8.9): a fresh token every call. */
export function createInviteLink(
  ctx: Context,
  loaded: LoadedMeal,
): { token: string; path: string; expiresAt: number } {
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const now = Math.trunc(ctx.clock.now());
  return mintLink(ctx, loaded.meal, caller.userId, now);
}

function mintLink(
  ctx: Context,
  meal: MealRow,
  createdBy: string,
  now: number,
): { token: string; path: string; expiresAt: number } {
  const { token, tokenHash } = newGuestToken();
  const expiresAt = meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS;
  ctx.h.sqlite
    .prepare(
      `INSERT INTO meal_links (token_hash, meal_id, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(tokenHash, meal.id, createdBy, expiresAt, now);
  return { token, path: `/j/${token}`, expiresAt };
}

/** `guest.preview` (§8.9). */
export function guestPreview(ctx: Context, token: string): GuestPreviewOutput {
  const now = Math.trunc(ctx.clock.now());
  const link = loadLink(ctx.h, token, now);
  if (link === null) invalidLink();
  const { meal } = link;
  const host = ctx.h.sqlite
    .prepare(
      `SELECT display_name AS name, species, colour, hat, acc
         FROM profiles WHERE user_id = ?`,
    )
    .get(meal.hostUserId) as
    | { name: string; species: string; colour: string; hat: string | null; acc: string | null }
    | undefined;
  const joinedCount = joinedMemberKeys(ctx.h, meal.id).length;
  const placeName =
    meal.placeId === null
      ? null
      : ((
          ctx.h.sqlite.prepare('SELECT name FROM places WHERE id = ?').get(meal.placeId) as
            { name: string } | undefined
        )?.name ?? null);
  return {
    host: {
      name: host?.name ?? '主揪',
      species: (host?.species ?? 'pig') as GuestPreviewOutput['host']['species'],
      colour: (host?.colour ?? 'orig') as GuestPreviewOutput['host']['colour'],
      hat: (host?.hat ?? null) as GuestPreviewOutput['host']['hat'],
      acc: (host?.acc ?? null) as GuestPreviewOutput['host']['acc'],
    },
    title: meal.title,
    meetAt: meal.meetAt,
    meetLabel: meal.meetLabel,
    placeName,
    mode: meal.mode,
    state: meal.state,
    memberNames: joinedMemberNames(ctx.h, meal.id),
    joinedCount,
    capacity: meal.capacity,
    full: joinedCount >= meal.capacity,
  };
}

function deterministicGuestLook(guestId: string): { species: string; colour: string } {
  const digest = createHash('sha256').update(guestId).digest();
  const species = SPECIES_KEYS[(digest[0] ?? 0) % SPECIES_KEYS.length] ?? 'pig';
  const colour = COLOUR_KEYS[(digest[1] ?? 0) % COLOUR_KEYS.length] ?? 'orig';
  return { species, colour };
}

function blockedWithJoined(h: DbHandle, mealId: string, userId: string): boolean {
  const rows = h.sqlite
    .prepare(
      `SELECT user_id AS userId FROM meal_members
        WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL`,
    )
    .all(mealId) as Array<{ userId: string }>;
  return rows.some((row) => isBlockedEitherWay(h, userId, row.userId));
}

/** `guest.join` (§8.9). */
export function guestJoin(
  ctx: Context,
  token: string,
  nickname: string | undefined,
): GuestJoinOutput {
  const now = Math.trunc(ctx.clock.now());
  const link = loadLink(ctx.h, token, now);
  if (link === null) invalidLink();
  const { meal } = link;

  if (ctx.userId !== null) {
    if (blockedWithJoined(ctx.h, meal.id, ctx.userId)) invalidLink();
    const status = ctx.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(meal.id, `u:${ctx.userId}`) as { status: string } | undefined;
    if (status?.status === 'joined') return { mealId: meal.id, as: 'user' };
    if (joinedMemberKeys(ctx.h, meal.id).length >= meal.capacity) {
      throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FULL });
    }
    joinAndAnnounce(ctx, meal, { userId: ctx.userId }, now);
    return { mealId: meal.id, as: 'user' };
  }

  if (nickname === undefined) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: MEAL_ERRORS.GUEST_NICKNAME });
  }
  if (ctx.guest !== null && ctx.guest.mealId === meal.id) {
    const status = ctx.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(meal.id, `g:${ctx.guest.guestId}`) as { status: string } | undefined;
    if (status?.status === 'joined') return { mealId: meal.id, as: 'guest' };
  }
  if (joinedMemberKeys(ctx.h, meal.id).length >= meal.capacity) {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FULL });
  }
  const guestId = createRuntimeIds(ctx.clock).next();
  const look = deterministicGuestLook(guestId);
  const { token: guestToken, tokenHash } = newGuestToken();
  ctx.h.sqlite
    .prepare(
      `INSERT INTO meal_guests (id, meal_id, nickname, species, colour, token_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(guestId, meal.id, nickname, look.species, look.colour, tokenHash, now);
  joinAndAnnounce(ctx, meal, { guestId }, now);
  ctx.res.setCookie(GUEST_COOKIE, guestToken, guestCookieOptions(ctx, meal, now));
  return { mealId: meal.id, as: 'guest' };
}

/** `guest.session` (§8.9): the guest cookie's meal and nickname, nothing else. */
export function guestSession(ctx: Context): { mealId: string; nickname: string } | null {
  if (ctx.guest === null || ctx.userId !== null) return null;
  const row = ctx.h.sqlite
    .prepare('SELECT nickname FROM meal_guests WHERE id = ?')
    .get(ctx.guest.guestId) as { nickname: string } | undefined;
  if (row === undefined) return null;
  return { mealId: ctx.guest.mealId, nickname: row.nickname };
}

function guestCookieOptions(ctx: Context, meal: MealRow, now: number) {
  const remainingMs = meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS - now;
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: ctx.cookieSecure ?? false,
    maxAge: Math.max(1, Math.ceil(remainingMs / 1000)),
  };
}

function joinAndAnnounce(
  ctx: Context,
  meal: MealRow,
  target: { userId: string } | { guestId: string },
  now: number,
): void {
  const memberKey = joinMember(ctx.h, meal.id, target, now);
  const version = bumpVersion(ctx.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
  const line = insertSystemLine(
    ctx.h,
    createRuntimeIds(ctx.clock),
    meal.id,
    `${memberDisplayName(ctx.h, memberKey)} 加入了`,
    now,
  );
  if (line !== null) fanoutSystemLine(fanout, ctx.h, line);
  fanout.publish(ctx.hub, version);
}
