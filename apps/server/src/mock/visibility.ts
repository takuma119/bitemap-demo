/**
 * Mock-world visibility (`rules.md` §20.4): mock people and their rows are
 * shown unless `MOCK_WORLD` is off or the viewer turned 示範資料 off.
 */
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles, users } from '../db/schema';

/** True when this viewer must not see mock people (`MOCK_WORLD` or their setting). */
export function hidesMock(h: DbHandle, viewerId: string | null, mockWorld: boolean): boolean {
  if (!mockWorld) return true;
  if (viewerId === null) return false;
  const row = h.db
    .select({ mockVisible: profiles.mockVisible })
    .from(profiles)
    .where(eq(profiles.userId, viewerId))
    .get();
  return row?.mockVisible === false;
}

/** True when the user itself is a mock persona. */
export function isMockUser(h: DbHandle, userId: string): boolean {
  const row = h.db.select({ isMock: users.isMock }).from(users).where(eq(users.id, userId)).get();
  return row?.isMock ?? false;
}
