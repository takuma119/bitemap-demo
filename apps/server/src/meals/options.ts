import { TRPCError } from '@trpc/server';

import { bumpVersion, joinedHubKeys, type MealCaller, type MealRow } from './access';
import { MealFanout } from './fanout';
import type { Context } from '../trpc/context';

function publishMealChange(ctx: Context, meal: MealRow, now: number): number {
  const version = bumpVersion(ctx.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
  fanout.publish(ctx.hub, version);
  return version;
}

export function addMealOption(ctx: Context, meal: MealRow, caller: MealCaller, placeId: string) {
  if (meal.state !== 'choosing' || meal.mode !== 'swipe') {
    throw new TRPCError({ code: 'CONFLICT', message: '飯局目前不能新增餐廳' });
  }
  const now = Math.trunc(ctx.clock.now());
  const added = ctx.h.sqlite.transaction(() => {
    const active = ctx.h.sqlite
      .prepare("SELECT 1 FROM places WHERE id = ? AND status = 'active'")
      .get(placeId);
    if (active === undefined)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '找不到這家餐廳' });
    const exists = ctx.h.sqlite
      .prepare('SELECT 1 FROM meal_options WHERE meal_id = ? AND place_id = ?')
      .get(meal.id, placeId);
    if (exists !== undefined) return false;
    const position = (
      ctx.h.sqlite
        .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM meal_options WHERE meal_id = ?')
        .get(meal.id) as { n: number }
    ).n;
    ctx.h.sqlite
      .prepare(
        'INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at) VALUES (?, ?, ?, 0, ?, ?)',
      )
      .run(meal.id, placeId, position, caller.memberKey, now);
    return true;
  })();
  return { added, version: added ? publishMealChange(ctx, meal, now) : meal.version };
}

export function voteMealOption(
  ctx: Context,
  meal: MealRow,
  caller: MealCaller,
  placeId: string,
  liked: boolean,
) {
  if (meal.state !== 'choosing' || meal.mode !== 'swipe') {
    throw new TRPCError({ code: 'CONFLICT', message: '飯局目前不能投票' });
  }
  const now = Math.trunc(ctx.clock.now());
  const result = ctx.h.sqlite.transaction(() => {
    const option = ctx.h.sqlite
      .prepare('SELECT 1 FROM meal_options WHERE meal_id = ? AND place_id = ?')
      .get(meal.id, placeId);
    if (option === undefined)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '這家餐廳不在候選清單' });
    const existing = ctx.h.sqlite
      .prepare('SELECT 1 FROM meal_votes WHERE meal_id = ? AND member_key = ? AND place_id = ?')
      .get(meal.id, caller.memberKey, placeId);
    if ((existing !== undefined) === liked) return false;
    if (liked) {
      ctx.h.sqlite
        .prepare(
          'INSERT INTO meal_votes (meal_id, member_key, place_id, voted_at, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(meal.id, caller.memberKey, placeId, now, now);
    } else {
      ctx.h.sqlite
        .prepare('DELETE FROM meal_votes WHERE meal_id = ? AND member_key = ? AND place_id = ?')
        .run(meal.id, caller.memberKey, placeId);
    }
    return true;
  })();
  return {
    liked,
    version: result ? publishMealChange(ctx, meal, now) : meal.version,
  };
}
