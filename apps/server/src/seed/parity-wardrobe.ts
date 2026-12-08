/**
 * Parity rows for 換裝 (WP5.6): v5's shot shows 小晴 owning and wearing the
 * ramen hat, with pig/orig already unlocked from onboarding. Only 小晴's own
 * rows are touched, so every other parity screen keeps its data; the profile
 * hat is the one visible side effect (the 我的 profile card draws it, and the
 * parity budget absorbs it).
 */
import { DAY_MS } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles, userItems } from '../db/schema';

const OWNED = ['species:pig', 'colour:orig', 'hat:ramen'] as const;

export function seedParityWardrobe(h: DbHandle, meId: string, now: number): void {
  const acquiredAt = now - 80 * DAY_MS;
  h.db
    .update(profiles)
    .set({ species: 'pig', colour: 'orig', hat: 'ramen', acc: null })
    .where(eq(profiles.userId, meId))
    .run();

  for (const itemId of OWNED) {
    h.db
      .insert(userItems)
      .values({
        userId: meId,
        itemId,
        source: 'onboarding',
        acquiredAt,
        createdAt: acquiredAt,
      })
      .onConflictDoNothing()
      .run();
  }
}
