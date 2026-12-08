/**
 * ETA and manual arrival claims (§8.9, §11.2): the 150 m rule, the
 * `meet_at − 30 min … meet_at + 90 min` window, guests skipping the distance,
 * idempotent repeats and the arrival system line.
 */
import {
  CHENGJU_WINDOW_AFTER_MS,
  CHENGJU_WINDOW_BEFORE_MS,
  MANUAL_CLAIM_RADIUS_M,
  haversineM,
  type MealClaimArrivalOutput,
} from '@bitemap/shared';

import { createRuntimeIds } from '../ids';
import type { Context } from '../trpc/context';
import { bumpVersion, joinedHubKeys, mealCaller, type LoadedMeal, type MealRow } from './access';
import { evaluateChengju } from './chengju';
import { MealFanout } from './fanout';
import { fanoutSystemLine, insertSystemLine, memberDisplayName } from './membership';

/** `meals.setEta` (§8.9): stores the minutes and stamps `eta_at`; null clears. */
export function setEta(ctx: Context, loaded: LoadedMeal, minutes: number | null): { ok: true } {
  const now = Math.trunc(ctx.clock.now());
  ctx.h.sqlite
    .prepare('UPDATE meal_members SET eta_min = ?, eta_at = ? WHERE meal_id = ? AND member_key = ?')
    .run(minutes, minutes === null ? null : now, loaded.meal.id, loaded.membership.memberKey);
  const version = bumpVersion(ctx.h, loaded.meal.id, now);
  const fanout = new MealFanout(loaded.meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, loaded.meal.id));
  fanout.publish(ctx.hub, version);
  return { ok: true };
}

function placePoint(h: Context['h'], meal: MealRow): { lat: number; lng: number } | null {
  if (meal.placeId === null) return null;
  const row = h.sqlite.prepare('SELECT lat, lng FROM places WHERE id = ?').get(meal.placeId) as
    { lat: number; lng: number } | undefined;
  return row ?? null;
}

/** `meals.claimArrival` (§8.9). */
export function claimArrival(ctx: Context, loaded: LoadedMeal): MealClaimArrivalOutput {
  const { meal, membership } = loaded;
  if (meal.state !== 'decided' && meal.state !== 'done') {
    return { accepted: false, reason: 'not_decided' };
  }
  const now = Math.trunc(ctx.clock.now());
  if (now < meal.meetAt - CHENGJU_WINDOW_BEFORE_MS || now > meal.meetAt + CHENGJU_WINDOW_AFTER_MS) {
    return { accepted: false, reason: 'window' };
  }

  const caller = mealCaller(ctx);
  if (caller.userId !== null) {
    const fix = ctx.presence.latest(caller.userId, now);
    if (fix === null) return { accepted: false, reason: 'no_fix' };
    const point = placePoint(ctx.h, meal);
    if (point === null || haversineM(fix, point) > MANUAL_CLAIM_RADIUS_M) {
      return { accepted: false, reason: 'too_far' };
    }
  }

  if (membership.arrivedAt !== null) {
    evaluateChengju({ h: ctx.h, hub: ctx.hub, keys: ctx.keys }, meal.id, now);
    return { accepted: true, arrivedAt: membership.arrivedAt };
  }

  ctx.h.sqlite
    .prepare(
      `UPDATE meal_members SET arrived_at = ?, arrival_method = 'manual'
        WHERE meal_id = ? AND member_key = ?`,
    )
    .run(now, meal.id, membership.memberKey);
  const version = bumpVersion(ctx.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
  const line = insertSystemLine(
    ctx.h,
    createRuntimeIds(ctx.clock),
    meal.id,
    `${memberDisplayName(ctx.h, membership.memberKey)} 到了`,
    now,
  );
  if (line !== null) fanoutSystemLine(fanout, ctx.h, line);
  fanout.publish(ctx.hub, version);
  evaluateChengju({ h: ctx.h, hub: ctx.hub, keys: ctx.keys }, meal.id, now);
  return { accepted: true, arrivedAt: now };
}
