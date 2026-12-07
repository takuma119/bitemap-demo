/**
 * 立刻隱身 and the hidden mode (`rules.md` §3.1, §3.7, §7): one transaction
 * switches the profile to `hidden`, ends the active intent and stops every
 * active precise share, then tells each share target the share ended.
 */
import type { VisibilityMode } from '@bitemap/shared';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { intents, preciseShares, preciseShareTargets, profiles } from '../db/schema';
import type { EventHub } from '../realtime/hub';
import { forgetPreciseFix } from './precise';

/**
 * Makes `userId` hidden and returns the mode they had before. Already hidden
 * is idempotent: the intent and share updates match no rows and no event is
 * published. Returns null when the user has no profile row.
 */
export function goHidden(
  h: DbHandle,
  hub: EventHub,
  userId: string,
  now: number,
): VisibilityMode | null {
  const stoppedTargets = h.db.transaction((tx) => {
    const profile = tx
      .select({ visibility: profiles.visibility })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .get();
    if (profile === undefined) return null;

    tx.update(profiles)
      .set({ visibility: 'hidden', updatedAt: now })
      .where(eq(profiles.userId, userId))
      .run();

    tx.update(intents)
      .set({ endedAt: now })
      .where(and(eq(intents.userId, userId), isNull(intents.endedAt)))
      .run();

    const active = tx
      .select({ id: preciseShares.id })
      .from(preciseShares)
      .where(
        and(
          eq(preciseShares.userId, userId),
          isNull(preciseShares.stoppedAt),
          gt(preciseShares.endsAt, now),
        ),
      )
      .all();
    if (active.length === 0) return { previous: profile.visibility, targets: [] };

    tx.update(preciseShares)
      .set({ stoppedAt: now })
      .where(
        inArray(
          preciseShares.id,
          active.map((share) => share.id),
        ),
      )
      .run();

    const rows = tx
      .select({ friendId: preciseShareTargets.friendId })
      .from(preciseShareTargets)
      .where(
        inArray(
          preciseShareTargets.shareId,
          active.map((share) => share.id),
        ),
      )
      .all();
    return { previous: profile.visibility, targets: [...new Set(rows.map((row) => row.friendId))] };
  });

  if (stoppedTargets === null) return null;
  // The stopped shares must not leave the last raw fix behind (§3.7).
  forgetPreciseFix(userId);
  for (const target of stoppedTargets.targets) {
    hub.publishToUser(target, { type: 'precise', sharerId: userId, ended: true });
  }
  return stoppedTargets.previous;
}
