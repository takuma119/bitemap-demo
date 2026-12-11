/**
 * `meals.create` and `meals.update` (`rules.md` §8.9): validation, the auto
 * title, the one create transaction and the filter lock after the first deck.
 */
import {
  MEAL_DEFAULT_CAPACITY,
  MEAL_ERRORS,
  autoMealTitle,
  meetAtValid,
  type MealCreateInput,
  type MealCreateOutput,
  type MealUpdateInput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { createRuntimeIds } from '../ids';
import { isMockUser } from '../mock/visibility';
import type { Context } from '../trpc/context';
import { bumpVersion, joinedHubKeys, mealCaller, readVersion, type LoadedMeal } from './access';
import { filtersLocked } from './deck-service';
import { MealFanout } from './fanout';
import { insertInvites, notifyMealInvites, selectInvitees } from './invites';
import { scheduleMealJobs } from './jobs';
import { profileOf } from './membership';

function badRequest(message: string): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
}

interface MeetPoint {
  lat: number;
  lng: number;
  label: string;
  spotId: string | null;
}

function resolveMeet(ctx: Context, meet: MealCreateInput['meet']): MeetPoint {
  if ('spotId' in meet) {
    const row = ctx.h.sqlite
      .prepare('SELECT id, name, lat, lng FROM town_spots WHERE id = ?')
      .get(meet.spotId) as { id: string; name: string; lat: number; lng: number } | undefined;
    if (row === undefined) badRequest('找不到集合地點');
    return { lat: row.lat, lng: row.lng, label: row.name, spotId: row.id };
  }
  return { lat: meet.lat, lng: meet.lng, label: meet.label, spotId: null };
}

/** `meals.create` (§8.9). */
export function createMealAction(ctx: Context, input: MealCreateInput): MealCreateOutput {
  const now = Math.trunc(ctx.clock.now());
  if (!meetAtValid(input.meetAt, now)) badRequest(MEAL_ERRORS.MEAL_MEET_AT);
  if (input.mode === 'fixed' && input.placeId === undefined) {
    badRequest(MEAL_ERRORS.MEAL_PLACE_REQUIRED);
  }
  if (input.mode === 'swipe' && input.placeId !== undefined) {
    badRequest(MEAL_ERRORS.MEAL_PLACE_REQUIRED);
  }
  if (input.mode === 'fixed' && (input.candidatePlaceIds?.length ?? 0) > 0) {
    badRequest(MEAL_ERRORS.MEAL_PLACE_REQUIRED);
  }
  if (input.placeId !== undefined) {
    const place = ctx.h.sqlite
      .prepare(`SELECT id FROM places WHERE id = ? AND status = 'active'`)
      .get(input.placeId) as { id: string } | undefined;
    if (place === undefined) badRequest(MEAL_ERRORS.MEAL_PLACE_REQUIRED);
  }
  if (input.candidatePlaceIds !== undefined) {
    for (const candidateId of input.candidatePlaceIds) {
      const candidate = ctx.h.sqlite
        .prepare(`SELECT id FROM places WHERE id = ? AND status = 'active'`)
        .get(candidateId) as { id: string } | undefined;
      if (candidate === undefined) badRequest(MEAL_ERRORS.MEAL_NOT_CANDIDATE);
    }
  }

  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const hostId = caller.userId;
  const profile = profileOf(ctx.h, hostId);
  if (input.womenOnly && profile?.gender !== 'female') {
    badRequest(MEAL_ERRORS.MEAL_OPTION_NOT_ALLOWED);
  }
  if (
    input.sameSchoolOnly &&
    (profile?.schoolId === null ||
      profile?.schoolId === undefined ||
      profile?.schoolVerifiedAt === null)
  ) {
    badRequest(MEAL_ERRORS.MEAL_OPTION_NOT_ALLOWED);
  }

  const meet = resolveMeet(ctx, input.meet);
  const capacity = input.capacity ?? MEAL_DEFAULT_CAPACITY;
  const selection = selectInvitees(ctx.h, hostId, input.inviteUserIds, {
    capacity,
    joinedCount: 1,
    joinedUserIds: [hostId],
    joinedMemberIds: new Set(),
    pendingInviteeIds: new Set(),
    pendingCount: 0,
  });
  const title = autoMealTitle(input.meetAt, 1 + selection.invited.length);
  const ids = createRuntimeIds(ctx.clock);
  const mealId = ids.next();
  const conversationId = ids.next();
  const jobs = ctx.jobs;
  if (jobs === undefined) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'missing job runner' });
  }

  ctx.h.sqlite.transaction(() => {
    ctx.h.sqlite
      .prepare(
        `INSERT INTO meals
           (id, host_user_id, title, meet_at, meet_lat, meet_lng, meet_label, meet_spot_id,
            mode, place_id, state, budget_max, open_to_nearby, approval_required, women_only,
            same_school_only, capacity, deck_round, decided_at, decision_kind, roulette_seed,
            spin_start_at, done_at, is_mock, updated_at, version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, NULL, NULL,
                 ?, ?, 1, ?)`,
      )
      .run(
        mealId,
        hostId,
        title,
        input.meetAt,
        meet.lat,
        meet.lng,
        meet.label,
        meet.spotId,
        input.mode,
        input.placeId ?? null,
        input.mode === 'fixed' ? 'decided' : 'choosing',
        input.budgetMax ?? null,
        input.openToNearby ? 1 : 0,
        input.approvalRequired ? 1 : 0,
        input.womenOnly ? 1 : 0,
        input.sameSchoolOnly ? 1 : 0,
        capacity,
        input.mode === 'fixed' ? now : null,
        input.mode === 'fixed' ? 'fixed' : null,
        isMockUser(ctx.h, hostId) ? 1 : 0,
        now,
        now,
      );
    ctx.h.sqlite
      .prepare(
        `INSERT INTO meal_members
           (meal_id, member_key, user_id, guest_id, role, status, joined_at, swipe_done_at,
            eta_min, eta_at, arrived_at, arrival_method, created_at)
         VALUES (?, ?, ?, NULL, 'host', 'joined', ?, NULL, NULL, NULL, NULL, NULL, ?)`,
      )
      .run(mealId, `u:${hostId}`, hostId, now, now);
    const insertFilter = ctx.h.sqlite.prepare(
      'INSERT INTO meal_food_filters (meal_id, food_key, created_at) VALUES (?, ?, ?)',
    );
    for (const foodKey of input.foodKeys) insertFilter.run(mealId, foodKey, now);
    if (input.mode === 'swipe') {
      const insertOption = ctx.h.sqlite.prepare(
        `INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at)
         VALUES (?, ?, ?, 0, ?, ?)`,
      );
      for (const [position, candidateId] of (input.candidatePlaceIds ?? []).entries()) {
        insertOption.run(mealId, candidateId, position, `u:${hostId}`, now);
      }
      const insertCandidate = ctx.h.sqlite.prepare(
        `INSERT INTO meal_candidates (meal_id, deck_round, position, place_id, why, score, created_at)
         VALUES (?, 1, ?, ?, NULL, 0, ?)`,
      );
      for (const [position, candidateId] of (input.candidatePlaceIds ?? []).slice(0, 6).entries()) {
        insertCandidate.run(mealId, position, candidateId, now);
      }
    }
    ctx.h.sqlite
      .prepare(
        `INSERT INTO conversations (id, kind, meal_id, dm_key, last_message_at, created_at)
         VALUES (?, 'meal', ?, NULL, ?, ?)`,
      )
      .run(conversationId, mealId, now, now);
    ctx.h.sqlite
      .prepare(
        `INSERT INTO conversation_members
           (conversation_id, member_key, last_read_message_id, muted, joined_at, left_at, created_at)
         VALUES (?, ?, NULL, 0, ?, NULL, ?)`,
      )
      .run(conversationId, `u:${hostId}`, now, now);
    insertInvites(ctx.h, ids, mealId, hostId, selection.invited, now);
    scheduleMealJobs(
      jobs,
      {
        id: mealId,
        meetAt: input.meetAt,
        mode: input.mode,
      },
      now,
    );
  })();

  const version = readVersion(ctx.h, mealId);
  const fanout = new MealFanout(mealId);
  fanout.addRecipients([hostId]);
  const invitees = ctx.h.sqlite
    .prepare(
      `SELECT id, to_user_id AS userId FROM meal_invites WHERE meal_id = ? AND status = 'pending'`,
    )
    .all(mealId) as Array<{ id: string; userId: string }>;
  for (const invitee of invitees) {
    fanout.push(invitee.userId, { type: 'invite', inviteId: invitee.id, mealId });
  }
  fanout.publish(ctx.hub, version);
  notifyMealInvites(
    ctx,
    mealId,
    hostId,
    input.meetAt,
    invitees.map((i) => i.userId),
  );

  return { id: mealId, invited: selection.invited, skipped: selection.skipped };
}

/** `meals.update` (§8.9): the host renames; filters lock after round 1 opens. */
export function updateMealAction(
  ctx: Context,
  loaded: LoadedMeal,
  input: MealUpdateInput,
): { version: number } {
  const now = Math.trunc(ctx.clock.now());
  const touchesFilters = input.foodKeys !== undefined || input.budgetMax !== undefined;
  if (touchesFilters && filtersLocked(ctx.h, loaded.meal.id)) {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FILTERS_LOCKED });
  }
  ctx.h.sqlite.transaction(() => {
    if (input.title !== undefined) {
      ctx.h.sqlite
        .prepare('UPDATE meals SET title = ?, updated_at = ? WHERE id = ?')
        .run(input.title, now, loaded.meal.id);
    }
    if (input.budgetMax !== undefined) {
      ctx.h.sqlite
        .prepare('UPDATE meals SET budget_max = ?, updated_at = ? WHERE id = ?')
        .run(input.budgetMax, now, loaded.meal.id);
    }
    if (input.foodKeys !== undefined) {
      ctx.h.sqlite.prepare('DELETE FROM meal_food_filters WHERE meal_id = ?').run(loaded.meal.id);
      const insert = ctx.h.sqlite.prepare(
        'INSERT INTO meal_food_filters (meal_id, food_key, created_at) VALUES (?, ?, ?)',
      );
      for (const foodKey of input.foodKeys) insert.run(loaded.meal.id, foodKey, now);
    }
  })();
  const version = bumpVersion(ctx.h, loaded.meal.id, now);
  const fanout = new MealFanout(loaded.meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, loaded.meal.id));
  fanout.publish(ctx.hub, version);
  return { version };
}
