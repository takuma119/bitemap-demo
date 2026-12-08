/**
 * Precise-share domain (`rules.md` §3.7, D15): a temporary exact-location
 * share with chosen friends. Positions are rounded to
 * `PRECISE_SHARE_DECIMALS`, hidden inside the sharer's home zone, and pushed
 * at most once per `PRECISE_SHARE_PUSH_INTERVAL_MS`. Night never pauses a
 * share; 立刻隱身 and the hidden mode stop them (`invisible.ts`).
 */
import {
  HOME_ZONE_RADIUS_M,
  PRECISE_SHARE_15M_MS,
  PRECISE_SHARE_1H_MS,
  PRECISE_SHARE_8H_MS,
  PRECISE_SHARE_DECIMALS,
  PRECISE_SHARE_MAX_TARGETS,
  PRECISE_SHARE_MEAL_MAX_AFTER_MEET_MS,
  PRECISE_SHARE_MIN_FRIENDSHIP_MS,
  PRECISE_SHARE_PUSH_INTERVAL_MS,
  PRECISE_ERRORS,
  haversineM,
  type LatLng,
  type OkOutput,
  type PreciseActiveOutput,
  type PreciseDuration,
  type PreciseMine,
  type PreciseStartOutput,
  type PreciseVisible,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals, preciseShares, preciseShareTargets, profiles } from '../db/schema';
import { createRuntimeIds } from '../ids';
import { hidesMock, isMockUser } from '../mock/visibility';
import { notify, type PushTransport } from '../notifications/notify';
import type { PresenceFix, PresenceStore } from '../presence/store';
import type { EventHub } from '../realtime/hub';
import {
  blockedEitherWaySet,
  friendIds,
  friendshipCreatedAt,
  isBlockedEitherWay,
} from '../social/relations';

/** A meal keeps a meal share alive while it is still being planned or decided. */
const LIVE_MEAL_STATES = ['choosing', 'decided'] as const;

const COORD_SCALE = 10 ** PRECISE_SHARE_DECIMALS;

/** The length of a timed share; `meal` ends with its meal instead. */
const TIMED_DURATION_MS = {
  '15m': PRECISE_SHARE_15M_MS,
  '1h': PRECISE_SHARE_1H_MS,
  '8h': PRECISE_SHARE_8H_MS,
} as const;

export interface PreciseShareRow {
  id: string;
  userId: string;
  mealId: string | null;
  startedAt: number;
  endsAt: number;
}

interface RememberedFix {
  shareId: string;
  lat: number;
  lng: number;
  at: number;
  /** Server arrival time, used to prefer the newest of two candidates. */
  receivedAt: number;
}

/**
 * The last fix each sharer produced while one of their shares was active.
 * Separate from `PresenceStore` because a precise share outlives the store's
 * 15-minute TTL (up to 8 h): targets keep seeing the last point.
 */
const lastFixes = new Map<string, RememberedFix>();

/** The last time each share pushed a fix, keyed by share id. */
const lastPushAt = new Map<string, number>();

/** Drops any remembered fix for `userId`: no raw position outlives its share. */
export function forgetPreciseFix(userId: string): void {
  lastFixes.delete(userId);
}

/** Test-only probe: whether `userId` still has a remembered fix. */
export function hasRememberedPreciseFix(userId: string): boolean {
  return lastFixes.has(userId);
}

/** Rounds a coordinate for the wire (§3.7: 4 decimals, ≈ 11 m). */
export function roundPreciseCoord(value: number): number {
  return Math.round(value * COORD_SCALE) / COORD_SCALE;
}

/** When a share started at `startedAt` for `duration` ends. */
export function endsAtFor(
  duration: PreciseDuration,
  startedAt: number,
  mealMeetAt: number | null = null,
): number {
  if (duration === 'meal') {
    if (mealMeetAt === null) throw new Error('meal share needs a meal');
    return mealMeetAt + PRECISE_SHARE_MEAL_MAX_AFTER_MEET_MS;
  }
  return startedAt + TIMED_DURATION_MS[duration];
}

/** The duration a stored share was started with. */
export function durationOf(share: {
  mealId: string | null;
  startedAt: number;
  endsAt: number;
}): PreciseDuration {
  if (share.mealId !== null) return 'meal';
  const span = share.endsAt - share.startedAt;
  if (span === PRECISE_SHARE_15M_MS) return '15m';
  if (span === PRECISE_SHARE_1H_MS) return '1h';
  return '8h';
}

/**
 * Whether a share is running at `now`: not stopped, before `ends_at`, and —
 * for a meal share — with its meal still `choosing` or `decided`.
 */
export function isActive(
  share: { stoppedAt: number | null; endsAt: number; mealId: string | null },
  now: number,
  mealState: string | null = null,
): boolean {
  if (share.stoppedAt !== null || now >= share.endsAt) return false;
  if (share.mealId === null) return true;
  return mealState === 'choosing' || mealState === 'decided';
}

/** The share rows running for `userId` at `now`, newest first. */
function activeSharesFor(h: DbHandle, userId: string, now: number): PreciseShareRow[] {
  return h.db
    .select({
      id: preciseShares.id,
      userId: preciseShares.userId,
      mealId: preciseShares.mealId,
      startedAt: preciseShares.startedAt,
      endsAt: preciseShares.endsAt,
    })
    .from(preciseShares)
    .leftJoin(meals, eq(meals.id, preciseShares.mealId))
    .where(
      and(
        eq(preciseShares.userId, userId),
        isNull(preciseShares.stoppedAt),
        gt(preciseShares.endsAt, now),
        or(isNull(preciseShares.mealId), inArray(meals.state, [...LIVE_MEAL_STATES])),
      ),
    )
    .orderBy(desc(preciseShares.startedAt))
    .all();
}

/** The target ids recorded on a share. */
function targetIdsFor(h: DbHandle, shareId: string): string[] {
  return h.db
    .select({ friendId: preciseShareTargets.friendId })
    .from(preciseShareTargets)
    .where(eq(preciseShareTargets.shareId, shareId))
    .all()
    .map((row) => row.friendId);
}

/** The sharer's home zone, when their profile has one. */
function homeZoneOf(h: DbHandle, userId: string): LatLng | null {
  const row = h.db
    .select({ lat: profiles.homeLat, lng: profiles.homeLng })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  if (row === undefined || row.lat === null || row.lng === null) return null;
  return { lat: row.lat, lng: row.lng };
}

/**
 * The newest position to show for `share`: the presence store's latest fix
 * (when it was taken during the share) or the remembered one that outlives
 * the store's TTL. Null when the share has no usable fix yet.
 */
function positionFor(
  presence: PresenceStore,
  share: { shareId: string; sharerId: string; startedAt: number },
  now: number,
): { lat: number; lng: number; at: number } | null {
  const live: PresenceFix | null = presence.latest(share.sharerId, now);
  const remembered = lastFixes.get(share.sharerId);
  const fromStore = live !== null && live.receivedAt >= share.startedAt ? live : null;
  const fromMemory =
    remembered !== undefined && remembered.shareId === share.shareId ? remembered : undefined;

  if (
    fromMemory !== undefined &&
    (fromStore === null || fromMemory.receivedAt > fromStore.receivedAt)
  ) {
    return { lat: fromMemory.lat, lng: fromMemory.lng, at: fromMemory.at };
  }
  if (fromStore === null) return null;
  return { lat: fromStore.lat, lng: fromStore.lng, at: Math.trunc(fromStore.at) };
}

/** A visible position plus the home-zone flag it was decided with. */
function visiblePosition(
  h: DbHandle,
  presence: PresenceStore,
  share: { shareId: string; sharerId: string; startedAt: number },
  now: number,
): { position: { lat: number; lng: number; at: number } | null; privacyZone: boolean } {
  const fix = positionFor(presence, share, now);
  if (fix === null) return { position: null, privacyZone: false };
  const home = homeZoneOf(h, share.sharerId);
  if (home !== null && haversineM(fix, home) <= HOME_ZONE_RADIUS_M) {
    return { position: null, privacyZone: true };
  }
  return {
    position: {
      lat: roundPreciseCoord(fix.lat),
      lng: roundPreciseCoord(fix.lng),
      at: fix.at,
    },
    privacyZone: false,
  };
}

/** Throws when a target is not an eligible friend for a precise share. */
function assertEligibleTarget(
  h: DbHandle,
  userId: string,
  friendId: string,
  now: number,
  mockWorld: boolean,
): void {
  // 示範資料 off: a persona target is treated exactly like a non-friend.
  if (hidesMock(h, userId, mockWorld) && isMockUser(h, friendId)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.notFriend });
  }
  if (isBlockedEitherWay(h, userId, friendId)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.notFriend });
  }
  const createdAt = friendshipCreatedAt(h, userId, friendId);
  if (createdAt === null) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.notFriend });
  }
  if (now - createdAt < PRECISE_SHARE_MIN_FRIENDSHIP_MS) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.tooNew });
  }
}

/** The meet time of a live meal the sharer has joined, or a rejection. */
function assertMealActive(h: DbHandle, userId: string, mealId: string): number {
  const meal = h.db
    .select({ state: meals.state, meetAt: meals.meetAt })
    .from(meals)
    .where(eq(meals.id, mealId))
    .get();
  if (meal === undefined || !LIVE_MEAL_STATES.includes(meal.state as 'choosing' | 'decided')) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.mealNotActive });
  }
  const member = h.db
    .select({ userId: mealMembers.userId })
    .from(mealMembers)
    .where(
      and(
        eq(mealMembers.mealId, mealId),
        eq(mealMembers.userId, userId),
        eq(mealMembers.status, 'joined'),
      ),
    )
    .get();
  if (member === undefined) {
    throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.mealNotActive });
  }
  return meal.meetAt;
}

export interface StartPreciseInput {
  h: DbHandle;
  hub: EventHub;
  clock: { now: () => number };
  userId: string;
  friendIds: string[];
  duration: PreciseDuration;
  mealId?: string;
  /** `MOCK_WORLD`; `undefined` counts as on. */
  mockWorld?: boolean;
  push?: PushTransport | null;
}

/**
 * Starts a share (`precise.start`): validates every target and the meal, then
 * stops the previous share, inserts the new one with its targets and tells the
 * dropped targets their share ended. One transaction, publishes after commit.
 */
export function startPreciseShare(input: StartPreciseInput): PreciseStartOutput {
  const { h, hub, userId, duration } = input;
  const friendIdsInput = input.friendIds;
  if (new Set(friendIdsInput).size !== friendIdsInput.length) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: PRECISE_ERRORS.duplicate });
  }
  if (friendIdsInput.length > PRECISE_SHARE_MAX_TARGETS) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: PRECISE_ERRORS.duplicate });
  }

  const startedAt = Math.trunc(input.clock.now());
  const mockWorld = input.mockWorld ?? true;
  for (const friendId of friendIdsInput) {
    assertEligibleTarget(h, userId, friendId, startedAt, mockWorld);
  }

  let mealMeetAt: number | null = null;
  if (duration === 'meal') {
    if (input.mealId === undefined) {
      throw new TRPCError({ code: 'FORBIDDEN', message: PRECISE_ERRORS.mealNotActive });
    }
    mealMeetAt = assertMealActive(h, userId, input.mealId);
  }
  const endsAt = endsAtFor(duration, startedAt, mealMeetAt);
  const shareId = createRuntimeIds(input.clock).next();
  const mealId = duration === 'meal' ? (input.mealId ?? null) : null;

  const { droppedTargets, stoppedPrevious } = h.db.transaction((tx) => {
    const previous = tx
      .select({ id: preciseShares.id })
      .from(preciseShares)
      .where(
        and(
          eq(preciseShares.userId, userId),
          isNull(preciseShares.stoppedAt),
          gt(preciseShares.endsAt, startedAt),
        ),
      )
      .all();

    let previousTargets: string[] = [];
    if (previous.length > 0) {
      const ids = previous.map((share) => share.id);
      tx.update(preciseShares)
        .set({ stoppedAt: startedAt })
        .where(inArray(preciseShares.id, ids))
        .run();
      previousTargets = tx
        .select({ friendId: preciseShareTargets.friendId })
        .from(preciseShareTargets)
        .where(inArray(preciseShareTargets.shareId, ids))
        .all()
        .map((row) => row.friendId);
    }

    tx.insert(preciseShares)
      .values({
        id: shareId,
        userId,
        mealId,
        startedAt,
        endsAt,
        stoppedAt: null,
        createdAt: startedAt,
      })
      .run();
    tx.insert(preciseShareTargets)
      .values(friendIdsInput.map((friendId) => ({ shareId, friendId, createdAt: startedAt })))
      .run();

    const next = new Set(friendIdsInput);
    return {
      droppedTargets: [...new Set(previousTargets)].filter((target) => !next.has(target)),
      stoppedPrevious: previous.length > 0,
    };
  });

  // A new share starts without a remembered point from the one it replaced.
  if (stoppedPrevious) forgetPreciseFix(userId);

  for (const target of droppedTargets) {
    hub.publishToUser(target, { type: 'precise', sharerId: userId, ended: true });
  }

  const sharerName =
    h.db
      .select({ displayName: profiles.displayName })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .get()?.displayName ?? '';
  const durationLabel: Record<PreciseDuration, string> = {
    '15m': '15 分鐘',
    '1h': '1 小時',
    '8h': '8 小時',
    meal: '到飯局結束',
  };
  const body = `${sharerName} 開始跟你分享位置（${durationLabel[duration]}）`;
  for (const friendId of friendIdsInput) {
    void notify(
      { h, hub, clock: input.clock, push: input.push ?? null, mockWorld },
      {
        userId: friendId,
        actorId: userId,
        kind: 'precise.started',
        refType: 'user',
        refId: userId,
        body,
      },
    );
  }
  return { shareId, endsAt };
}

/** Ends every running share of `userId` and tells each target (`precise.stop`). */
export function stopPreciseShares(
  h: DbHandle,
  hub: EventHub,
  userId: string,
  now: number,
): OkOutput {
  const stoppedAt = Math.trunc(now);
  const targets = h.db.transaction((tx) => {
    const active = tx
      .select({ id: preciseShares.id })
      .from(preciseShares)
      .where(
        and(
          eq(preciseShares.userId, userId),
          isNull(preciseShares.stoppedAt),
          gt(preciseShares.endsAt, stoppedAt),
        ),
      )
      .all();
    if (active.length === 0) return [];

    const ids = active.map((share) => share.id);
    tx.update(preciseShares).set({ stoppedAt }).where(inArray(preciseShares.id, ids)).run();
    for (const id of ids) lastPushAt.delete(id);
    return tx
      .select({ friendId: preciseShareTargets.friendId })
      .from(preciseShareTargets)
      .where(inArray(preciseShareTargets.shareId, ids))
      .all()
      .map((row) => row.friendId);
  });

  forgetPreciseFix(userId);

  for (const target of new Set(targets)) {
    hub.publishToUser(target, { type: 'precise', sharerId: userId, ended: true });
  }
  return { ok: true };
}

/** `precise.active`: my share plus the shares of mine that target `userId`. */
export function preciseActive(
  h: DbHandle,
  presence: PresenceStore,
  userId: string,
  now: number,
  mockWorld = true,
): PreciseActiveOutput {
  const hides = hidesMock(h, userId, mockWorld);
  const [current] = activeSharesFor(h, userId, now);
  let mine: PreciseMine | null = null;
  if (current !== undefined) {
    const targets = h.db
      .select({ userId: profiles.userId, displayName: profiles.displayName })
      .from(preciseShareTargets)
      .innerJoin(profiles, eq(profiles.userId, preciseShareTargets.friendId))
      .where(eq(preciseShareTargets.shareId, current.id))
      .all()
      .filter((target) => !(hides && isMockUser(h, target.userId)));
    mine = {
      shareId: current.id,
      duration: durationOf(current),
      startedAt: current.startedAt,
      endsAt: current.endsAt,
      targets,
    };
  } else {
    // No share of mine is running, so nothing of mine may stay remembered.
    forgetPreciseFix(userId);
  }

  const rows = h.db
    .select({
      shareId: preciseShares.id,
      sharerId: preciseShares.userId,
      startedAt: preciseShares.startedAt,
      endsAt: preciseShares.endsAt,
      displayName: profiles.displayName,
      species: profiles.species,
      colour: profiles.colour,
      hat: profiles.hat,
      acc: profiles.acc,
    })
    .from(preciseShareTargets)
    .innerJoin(preciseShares, eq(preciseShares.id, preciseShareTargets.shareId))
    .leftJoin(meals, eq(meals.id, preciseShares.mealId))
    .innerJoin(profiles, eq(profiles.userId, preciseShares.userId))
    .where(
      and(
        eq(preciseShareTargets.friendId, userId),
        isNull(preciseShares.stoppedAt),
        gt(preciseShares.endsAt, now),
        or(isNull(preciseShares.mealId), inArray(meals.state, [...LIVE_MEAL_STATES])),
      ),
    )
    .all();

  const friends = friendIds(h, userId);
  const blocked = blockedEitherWaySet(h, userId);
  const visible: PreciseVisible[] = [];
  for (const row of rows) {
    if (!friends.has(row.sharerId) || blocked.has(row.sharerId)) continue;
    if (hides && isMockUser(h, row.sharerId)) continue;
    const { position, privacyZone } = visiblePosition(h, presence, row, now);
    visible.push({
      sharerId: row.sharerId,
      displayName: row.displayName,
      species: row.species,
      colour: row.colour,
      hat: row.hat ?? null,
      acc: row.acc ?? null,
      endsAt: row.endsAt,
      position,
      privacyZone,
    });
  }

  return { mine, visible };
}

/** The event for one target: coordinates, or the home-zone notice. */
function eventFor(
  sharerId: string,
  fix: { lat: number; lng: number; at: number },
  home: LatLng | null,
) {
  if (home !== null && haversineM(fix, home) <= HOME_ZONE_RADIUS_M) {
    return { type: 'precise' as const, sharerId, privacyZone: true as const, at: fix.at };
  }
  return {
    type: 'precise' as const,
    sharerId,
    lat: roundPreciseCoord(fix.lat),
    lng: roundPreciseCoord(fix.lng),
    at: fix.at,
  };
}

export interface RecordFixInput {
  h: DbHandle;
  hub: EventHub;
  presence: PresenceStore;
  userId: string;
  fix: { lat: number; lng: number; at: number };
  now: number;
}

/**
 * Runs after a `presence.update` fix is accepted: remembers it for the active
 * share and pushes it to each eligible target, throttled per share.
 */
export function recordPreciseFix(input: RecordFixInput): void {
  const { h, hub, userId, now } = input;
  const [share] = activeSharesFor(h, userId, now);
  if (share === undefined) {
    forgetPreciseFix(userId);
    return;
  }

  const at = Math.trunc(input.fix.at);
  lastFixes.set(userId, {
    shareId: share.id,
    lat: input.fix.lat,
    lng: input.fix.lng,
    at,
    receivedAt: now,
  });

  const previousPush = lastPushAt.get(share.id);
  if (previousPush !== undefined && now - previousPush < PRECISE_SHARE_PUSH_INTERVAL_MS) return;

  const friends = friendIds(h, userId);
  const blocked = blockedEitherWaySet(h, userId);
  const targets = targetIdsFor(h, share.id).filter(
    (target) => friends.has(target) && !blocked.has(target),
  );
  if (targets.length === 0) return;

  const event = eventFor(
    userId,
    { lat: input.fix.lat, lng: input.fix.lng, at },
    homeZoneOf(h, userId),
  );
  lastPushAt.set(share.id, now);
  for (const target of targets) {
    hub.publishToUser(target, event);
  }
}
