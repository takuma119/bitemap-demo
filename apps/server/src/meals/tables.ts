/**
 * Open tables (§8.7, §8.9): `joinable`, `table`, `requestJoin`,
 * `approveJoin` and the 見面之前 acknowledgement. Strangers see the host's
 * daily alias, the creature and the seats — never a name or a user id.
 */
import {
  CUISINE_KEYS,
  DAY_MS,
  MEAL_ERRORS,
  taipeiDay,
  haversineM,
  type CuisineKey,
  type MealJoinableOutput,
  type MealRequestJoinOutput,
  type MealTableOutput,
  type MealTableSummary,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { createRuntimeIds } from '../ids';
import { isMockUser } from '../mock/visibility';
import { formatTaipeiHHMM, notify } from '../notifications/notify';
import { dailyAlias } from '../privacy/alias';
import { areFriends, isBlockedEitherWay } from '../social/relations';
import type { Context } from '../trpc/context';
import {
  bumpVersion,
  hidesMockMeal,
  hubKeyForMemberKey,
  joinedHubKeys,
  joinedMemberKeys,
  mealCaller,
  readMeal,
  runtimeOf,
  type LoadedMeal,
  type MealRow,
} from './access';
import { reliabilityFor } from './chengju';
import { MealFanout } from './fanout';
import {
  fanoutSystemLine,
  insertSystemLine,
  joinMember,
  memberDisplayName,
  profileOf,
} from './membership';
import { mealRefOf } from './refs';

const TABLE_WINDOW_MS = DAY_MS;
const JOIN_RADIUS_M = 1_500;

interface EligibilityOk {
  ok: true;
}

interface EligibilityReason {
  ok: false;
  reason: 'full' | 'women_only' | 'same_school' | 'state';
}

type Eligibility = EligibilityOk | EligibilityReason;

function joinedUserMembers(h: Parameters<typeof joinedMemberKeys>[0], mealId: string): string[] {
  return h.sqlite
    .prepare(
      `SELECT user_id AS userId FROM meal_members
        WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL`,
    )
    .all(mealId)
    .map((row) => (row as { userId: string }).userId);
}

function blockedWithMembers(
  h: Parameters<typeof joinedMemberKeys>[0],
  mealId: string,
  viewerId: string,
): boolean {
  return joinedUserMembers(h, mealId).some((member) => isBlockedEitherWay(h, viewerId, member));
}

function membershipStatus(
  h: Parameters<typeof joinedMemberKeys>[0],
  mealId: string,
  userId: string,
): 'joined' | 'requested' | 'declined' | 'none' {
  const row = h.sqlite
    .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
    .get(mealId, `u:${userId}`) as { status: string } | undefined;
  if (row === undefined) return 'none';
  if (row.status === 'joined' || row.status === 'requested' || row.status === 'declined') {
    return row.status;
  }
  return 'none';
}

function sameVerifiedSchool(ctx: Context, viewerId: string, hostId: string): boolean {
  const viewer = profileOf(ctx.h, viewerId);
  const host = profileOf(ctx.h, hostId);
  return (
    viewer?.schoolId !== null &&
    viewer?.schoolId !== undefined &&
    viewer.schoolVerifiedAt !== null &&
    host?.schoolId === viewer.schoolId &&
    host?.schoolVerifiedAt !== null
  );
}

function eligibilityOfTable(ctx: Context, meal: MealRow, viewerId: string): Eligibility {
  if (meal.state !== 'choosing' && meal.state !== 'decided') return { ok: false, reason: 'state' };
  if (joinedMemberKeys(ctx.h, meal.id).length >= meal.capacity) {
    return { ok: false, reason: 'full' };
  }
  if (meal.womenOnly) {
    const viewer = profileOf(ctx.h, viewerId);
    if (viewer?.gender !== 'female') return { ok: false, reason: 'women_only' };
  }
  if (meal.sameSchoolOnly && !sameVerifiedSchool(ctx, viewerId, meal.hostUserId)) {
    return { ok: false, reason: 'same_school' };
  }
  return { ok: true };
}

function tableVisible(ctx: Context, meal: MealRow, viewerId: string): boolean {
  const now = Math.trunc(ctx.clock.now());
  if (!meal.openToNearby) return false;
  if (!(now < meal.meetAt && meal.meetAt <= now + TABLE_WINDOW_MS)) return false;
  if (hidesMockMeal(runtimeOf(ctx), viewerId) && meal.isMock) return false;
  return !blockedWithMembers(ctx.h, meal.id, viewerId);
}

function placeNameOf(ctx: Context, meal: MealRow): string | null {
  if (meal.placeId === null) return null;
  return (
    (
      ctx.h.sqlite.prepare('SELECT name FROM places WHERE id = ?').get(meal.placeId) as
        { name: string } | undefined
    )?.name ?? null
  );
}

/**
 * Distinct place categories for a table: the decided place first, then the
 * candidates in position order. Categories are `CuisineKey`s, matching the
 * map's cuisine filter (`places-browse`).
 */
function cuisinesOf(
  ctx: Context,
  meal: MealRow,
  candidatePlaceIds: readonly string[],
): CuisineKey[] {
  const ordered = [meal.placeId, ...candidatePlaceIds].filter(
    (placeId): placeId is string => placeId !== null,
  );
  const stmt = ctx.h.sqlite.prepare('SELECT category FROM places WHERE id = ?');
  const seen = new Set<CuisineKey>();
  const cuisines: CuisineKey[] = [];
  for (const placeId of ordered) {
    const row = stmt.get(placeId) as { category: string } | undefined;
    if (row === undefined) continue;
    if (!(CUISINE_KEYS as readonly string[]).includes(row.category)) continue;
    const key = row.category as CuisineKey;
    if (seen.has(key)) continue;
    seen.add(key);
    cuisines.push(key);
  }
  return cuisines;
}

function hostView(ctx: Context, meal: MealRow, viewerId: string): MealTableOutput['host'] {
  const profile = profileOf(ctx.h, meal.hostUserId);
  const isFriend = areFriends(ctx.h, viewerId, meal.hostUserId);
  const name =
    profile === null
      ? '主揪'
      : isFriend
        ? profile.displayName
        : dailyAlias(meal.hostUserId, taipeiDay(ctx.clock.now()), runtimeOf(ctx).keys.alias);
  const tags = ctx.h.sqlite
    .prepare('SELECT tag_key AS tagKey FROM profile_taste_tags WHERE user_id = ?')
    .all(meal.hostUserId)
    .map((row) => (row as { tagKey: string }).tagKey);
  return {
    name,
    isFriend,
    species: (profile?.species ?? 'pig') as MealTableOutput['host']['species'],
    colour: (profile?.colour ?? 'orig') as MealTableOutput['host']['colour'],
    hat: (profile?.hat ?? null) as MealTableOutput['host']['hat'],
    acc: (profile?.acc ?? null) as MealTableOutput['host']['acc'],
    titleKey: profile?.titleKey ?? 'newbie',
    tasteTags: tags,
    sameSchool: sameVerifiedSchool(ctx, viewerId, meal.hostUserId),
    reliability: reliabilityFor(ctx.h, meal.hostUserId),
  };
}

function seatsOf(
  ctx: Context,
  meal: MealRow,
): Array<{
  species: MealTableOutput['seats'][number]['species'];
  colour: MealTableOutput['seats'][number]['colour'];
  hat: string | null;
  acc: string | null;
}> {
  const rows = ctx.h.sqlite
    .prepare(
      `SELECT mm.user_id AS userId, mm.guest_id AS guestId,
              p.species AS userSpecies, p.colour AS userColour,
              p.hat AS userHat, p.acc AS userAcc,
              g.species AS guestSpecies, g.colour AS guestColour
         FROM meal_members mm
         LEFT JOIN profiles p ON p.user_id = mm.user_id
         LEFT JOIN meal_guests g ON g.id = mm.guest_id
        WHERE mm.meal_id = ? AND mm.status = 'joined'
        ORDER BY mm.joined_at, mm.member_key`,
    )
    .all(meal.id) as Array<{
    userId: string | null;
    guestId: string | null;
    userSpecies: string | null;
    userColour: string | null;
    userHat: string | null;
    userAcc: string | null;
    guestSpecies: string | null;
    guestColour: string | null;
  }>;
  return rows.map((row) =>
    row.guestId !== null
      ? {
          species: (row.guestSpecies ?? 'pig') as MealTableOutput['seats'][number]['species'],
          colour: (row.guestColour ?? 'orig') as MealTableOutput['seats'][number]['colour'],
          hat: null,
          acc: null,
        }
      : {
          species: (row.userSpecies ?? 'pig') as MealTableOutput['seats'][number]['species'],
          colour: (row.userColour ?? 'orig') as MealTableOutput['seats'][number]['colour'],
          hat: row.userHat ?? null,
          acc: row.userAcc ?? null,
        },
  );
}

/** `meals.table` (§8.9): visible tables only; invisible answers like missing. */
export function tableView(ctx: Context, mealId: string): MealTableOutput {
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const meal = readMeal(ctx.h, mealId);
  if (meal === undefined || !tableVisible(ctx, meal, caller.userId)) {
    throw new TRPCError({ code: 'NOT_FOUND', message: MEAL_ERRORS.MEAL_NOT_FOUND });
  }
  const viewerId = caller.userId;
  return {
    id: meal.id,
    state: meal.state,
    mode: meal.mode,
    meetAt: meal.meetAt,
    meetLabel: meal.meetLabel,
    placeName: placeNameOf(ctx, meal),
    joinedCount: joinedMemberKeys(ctx.h, meal.id).length,
    capacity: meal.capacity,
    rules: {
      approvalRequired: meal.approvalRequired,
      womenOnly: meal.womenOnly,
      sameSchoolOnly: meal.sameSchoolOnly,
    },
    host: hostView(ctx, meal, viewerId),
    seats: seatsOf(ctx, meal),
    myStatus: membershipStatus(ctx.h, meal.id, viewerId),
    eligibility: eligibilityOfTable(ctx, meal, viewerId),
    ackNeeded: profileOf(ctx.h, viewerId)?.tableRulesAckAt === null,
  };
}

/** `meals.joinable` (§8.7, §8.9): near, eligible, not full, not joined. */
export function joinableView(
  ctx: Context,
  input: { lat: number; lng: number },
): MealJoinableOutput {
  const rt = runtimeOf(ctx);
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const viewerId = caller.userId;
  const now = Math.trunc(ctx.clock.now());
  const hides = hidesMockMeal(rt, viewerId);
  const point = { lat: input.lat, lng: input.lng };
  const rows = ctx.h.sqlite
    .prepare(
      `SELECT * FROM meals
        WHERE open_to_nearby = 1 AND state IN ('choosing', 'decided')
        ORDER BY meet_at, id`,
    )
    .all() as Array<Record<string, unknown>>;
  const tables: MealTableSummary[] = [];
  for (const raw of rows) {
    const meal = mealRowFromRaw(raw);
    if (!(now < meal.meetAt && meal.meetAt <= now + TABLE_WINDOW_MS)) continue;
    if (hides && meal.isMock) continue;
    if (blockedWithMembers(ctx.h, meal.id, viewerId)) continue;
    if (membershipStatus(ctx.h, meal.id, viewerId) === 'joined') continue;
    if (eligibilityOfTable(ctx, meal, viewerId).ok !== true) continue;
    const distanceM = haversineM(point, { lat: meal.meetLat, lng: meal.meetLng });
    if (distanceM > JOIN_RADIUS_M) continue;
    const host = hostView(ctx, meal, viewerId);
    const candidatePlaceIds = (
      ctx.h.sqlite
        .prepare(
          'SELECT place_id AS placeId FROM meal_options WHERE meal_id = ? ORDER BY position, place_id',
        )
        .all(meal.id) as Array<{ placeId: string }>
    ).map((row) => row.placeId);
    tables.push({
      id: meal.id,
      title: meal.title,
      meetAt: meal.meetAt,
      meetLabel: meal.meetLabel,
      placeName: placeNameOf(ctx, meal),
      joinedCount: joinedMemberKeys(ctx.h, meal.id).length,
      capacity: meal.capacity,
      approvalRequired: meal.approvalRequired,
      womenOnly: meal.womenOnly,
      sameSchoolOnly: meal.sameSchoolOnly,
      distanceM: Math.round(distanceM),
      host: {
        name: host.name,
        isFriend: host.isFriend,
        species: host.species,
        colour: host.colour,
        hat: host.hat,
        acc: host.acc,
      },
      myStatus: membershipStatus(ctx.h, meal.id, viewerId) === 'requested' ? 'requested' : 'none',
      placeId: meal.placeId,
      candidatePlaceIds,
      cuisines: cuisinesOf(ctx, meal, candidatePlaceIds),
      seats: seatsOf(ctx, meal),
    });
  }

  const friendIntents = friendIntentView(ctx, viewerId, now);
  return { tables, friendIntents };
}

function friendIntentView(
  ctx: Context,
  viewerId: string,
  now: number,
): MealJoinableOutput['friendIntents'] {
  const friendRows = ctx.h.sqlite
    .prepare(
      `SELECT CASE WHEN user_low = ? THEN user_high ELSE user_low END AS friendId
         FROM friendships WHERE user_low = ? OR user_high = ?`,
    )
    .all(viewerId, viewerId, viewerId)
    .map((row) => (row as { friendId: string }).friendId);
  if (friendRows.length === 0) return [];
  const placeholders = friendRows.map(() => '?').join(', ');
  const rows = ctx.h.sqlite
    .prepare(
      `SELECT i.user_id AS userId, i.food_key AS foodKey, i.until_at AS untilAt,
              p.display_name AS name, p.species, p.colour, p.hat, p.acc
         FROM intents i
         JOIN profiles p ON p.user_id = i.user_id
        WHERE i.user_id IN (${placeholders})
          AND i.ended_at IS NULL AND i.until_at > ?
        ORDER BY i.until_at`,
    )
    .all(...friendRows, now) as Array<{
    userId: string;
    foodKey: MealJoinableOutput['friendIntents'][number]['foodKey'];
    untilAt: number;
    name: string;
    species: string;
    colour: string;
    hat: string | null;
    acc: string | null;
  }>;
  const hidesMock = hidesMockMeal(runtimeOf(ctx), viewerId);
  return rows
    .filter((row) => !isBlockedEitherWay(ctx.h, viewerId, row.userId))
    .filter((row) => !hidesMock || !isMockUser(ctx.h, row.userId))
    .map((row) => ({
      userId: row.userId,
      name: row.name,
      species: row.species as MealJoinableOutput['friendIntents'][number]['species'],
      colour: row.colour as MealJoinableOutput['friendIntents'][number]['colour'],
      hat: row.hat as MealJoinableOutput['friendIntents'][number]['hat'],
      acc: row.acc as MealJoinableOutput['friendIntents'][number]['acc'],
      foodKey: row.foodKey,
      untilAt: row.untilAt,
    }));
}

function mealRowFromRaw(raw: Record<string, unknown>): MealRow {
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

/** `meals.requestJoin` (§8.9): ack, then the table checks in their order. */
export function requestJoin(ctx: Context, mealId: string): MealRequestJoinOutput {
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const viewerId = caller.userId;
  const meal = readMeal(ctx.h, mealId);
  if (meal === undefined || !tableVisible(ctx, meal, viewerId)) {
    throw new TRPCError({ code: 'NOT_FOUND', message: MEAL_ERRORS.MEAL_NOT_FOUND });
  }
  const status = membershipStatus(ctx.h, meal.id, viewerId);
  if (status === 'joined') {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_ALREADY_MEMBER });
  }
  if (status === 'requested') return { status: 'requested' };
  if (status === 'declined') {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_REQUEST_DECLINED });
  }
  // The 見面之前 acknowledgement guards meeting strangers; friends skip it.
  if (
    !areFriends(ctx.h, viewerId, meal.hostUserId) &&
    profileOf(ctx.h, viewerId)?.tableRulesAckAt === null
  ) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: MEAL_ERRORS.MEAL_RULES_ACK });
  }
  const eligibility = eligibilityOfTable(ctx, meal, viewerId);
  if (eligibility.ok !== true) {
    if (eligibility.reason === 'full') {
      throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FULL });
    }
    throw new TRPCError({ code: 'FORBIDDEN', message: MEAL_ERRORS.MEAL_INELIGIBLE });
  }

  const now = Math.trunc(ctx.clock.now());
  if (meal.approvalRequired) {
    ctx.h.sqlite
      .prepare(
        `INSERT INTO meal_members
           (meal_id, member_key, user_id, guest_id, role, status, joined_at, swipe_done_at,
            eta_min, eta_at, arrived_at, arrival_method, created_at)
         VALUES (?, ?, ?, NULL, 'member', 'requested', ?, NULL, NULL, NULL, NULL, NULL, ?)
         ON CONFLICT(meal_id, member_key)
         DO UPDATE SET status = 'requested', joined_at = excluded.joined_at`,
      )
      .run(meal.id, `u:${viewerId}`, viewerId, now, now);
    const version = bumpVersion(ctx.h, meal.id, now);
    const fanout = new MealFanout(meal.id);
    fanout.addRecipients([meal.hostUserId]);
    fanout.publish(ctx.hub, version);
    void notify(
      {
        h: ctx.h,
        hub: ctx.hub,
        clock: ctx.clock,
        push: ctx.push ?? null,
        mockWorld: ctx.mockWorld ?? true,
      },
      {
        userId: meal.hostUserId,
        actorId: viewerId,
        kind: 'meal.joinRequest',
        refType: 'meal',
        refId: meal.id,
        body: '有人想加入你的開放飯局',
      },
    );
    return { status: 'requested' };
  }

  const memberKey = joinMember(ctx.h, meal.id, { userId: viewerId }, now);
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
  return { status: 'joined' };
}

/** `meals.approveJoin` (§8.9): the host approves or declines a pending `ref`. */
export function approveJoin(
  ctx: Context,
  loaded: LoadedMeal,
  ref: string,
  approve: boolean,
): { status: 'joined' | 'declined' } {
  const keys = runtimeOf(ctx).keys;
  const meal = loaded.meal;
  const requested = ctx.h.sqlite
    .prepare(
      `SELECT member_key AS memberKey, user_id AS userId, joined_at AS joinedAt
         FROM meal_members WHERE meal_id = ? AND status = 'requested'`,
    )
    .all(meal.id) as Array<{ memberKey: string; userId: string | null; joinedAt: number }>;
  const target = requested.find((row) => mealRefOf(keys.mealRef, meal.id, row.memberKey) === ref);
  if (target === undefined || target.userId === null) {
    throw new TRPCError({ code: 'NOT_FOUND', message: '找不到這個請求' });
  }
  const now = Math.trunc(ctx.clock.now());
  if (approve && joinedMemberKeys(ctx.h, meal.id).length >= meal.capacity) {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FULL });
  }
  if (!approve) {
    ctx.h.sqlite
      .prepare(`UPDATE meal_members SET status = 'declined' WHERE meal_id = ? AND member_key = ?`)
      .run(meal.id, target.memberKey);
    const version = bumpVersion(ctx.h, meal.id, now);
    const fanout = new MealFanout(meal.id);
    fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
    fanout.addRecipients([hubKeyForMemberKey(target.memberKey)]);
    fanout.publish(ctx.hub, version);
    return { status: 'declined' };
  }

  const memberKey = joinMember(ctx.h, meal.id, { userId: target.userId }, now);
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
  void notify(
    {
      h: ctx.h,
      hub: ctx.hub,
      clock: ctx.clock,
      push: ctx.push ?? null,
      mockWorld: ctx.mockWorld ?? true,
    },
    {
      userId: target.userId,
      actorId: meal.hostUserId,
      kind: 'meal.approved',
      refType: 'meal',
      refId: meal.id,
      body: `你加入了 ${formatTaipeiHHMM(meal.meetAt)} 的飯局`,
    },
  );
  return { status: 'joined' };
}

/** `meals.ackTableRules` (§8.9). */
export function ackTableRules(ctx: Context): { ackAt: number } {
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const now = Math.trunc(ctx.clock.now());
  const changed = ctx.h.sqlite
    .prepare('UPDATE profiles SET table_rules_ack_at = ?, updated_at = ? WHERE user_id = ?')
    .run(now, now, caller.userId).changes;
  if (changed === 0) throw new TRPCError({ code: 'NOT_FOUND', message: '找不到個人資料' });
  return { ackAt: now };
}
