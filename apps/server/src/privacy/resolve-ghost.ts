/**
 * Resolves a today's ghost id to its subject (`people.ghost`, §6 message
 * requests and ghost reports/blocks). A ghost is visible only through the same
 * privacy engine the map uses, so an unknown, hidden or blocked id resolves to
 * `null`; no identity crosses this boundary.
 */
import { taipeiDay, type Ghost } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, eq, gt, isNull } from 'drizzle-orm';

import { intents } from '../db/schema';
import type { Context } from '../trpc/context';
import { ghostIdFor } from './alias';
import { assembleEntries, loadViewer } from './assemble';
import { viewFor, type EngineKeys } from './engine';

export interface ResolvedGhost {
  userId: string;
  ghost: Ghost;
  /** The subject's active intent row id, or `null` when it has none. */
  intentId: string | null;
}

/** The visible ghost behind `ghostId`, or `null` when there is none. */
export function resolveGhost(ctx: Context, ghostId: string): ResolvedGhost | null {
  const keys = ctx.keys;
  if (keys === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'social keys unavailable',
    });
  }
  if (ctx.userId === null) return null;

  const now = ctx.clock.now();
  const viewer = loadViewer(ctx.h, ctx.presence, ctx.userId, now);
  const engineKeys: EngineKeys = { alias: keys.alias, ghost: keys.ghost, jitter: keys.jitter };
  const day = taipeiDay(now);
  const entries = assembleEntries({
    h: ctx.h,
    presence: ctx.presence,
    viewer,
    now,
    keys: engineKeys,
    mockWorld: ctx.mockWorld,
    demoScenario: ctx.demoScenario,
  });

  for (const entry of entries) {
    if (ghostIdFor(entry.subject.userId, day, keys.ghost) !== ghostId) continue;
    const view = viewFor(viewer, entry, now, engineKeys);
    if (view === null || view.kind !== 'ghost') continue;

    const intent = ctx.h.db
      .select({ id: intents.id })
      .from(intents)
      .where(
        and(
          eq(intents.userId, entry.subject.userId),
          isNull(intents.endedAt),
          gt(intents.untilAt, now),
        ),
      )
      .get();
    return {
      userId: entry.subject.userId,
      ghost: view.ghost,
      intentId: intent?.id ?? null,
    };
  }
  return null;
}
