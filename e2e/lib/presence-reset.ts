/**
 * Resets the shared presence instance between specs: an in-memory fix lives for
 * 15 minutes, so a ghost left by an earlier spec would otherwise leak into the
 * next one's snapshot. The dev clock offset is global too, so it goes back to 0.
 */
import type { APIRequestContext } from '@playwright/test';

import { PRESENCE_BASE_URL } from './presence-constants';

export async function resetPresence(request: APIRequestContext): Promise<void> {
  const presence = await request.post(`${PRESENCE_BASE_URL}/api/dev/presence/reset`);
  if (!presence.ok()) {
    throw new Error(`POST /api/dev/presence/reset -> ${presence.status()}`);
  }
  const clock = await request.post(`${PRESENCE_BASE_URL}/api/dev/clock`, {
    data: { offsetMs: 0 },
  });
  if (!clock.ok()) {
    throw new Error(`POST /api/dev/clock -> ${clock.status()}`);
  }
}
