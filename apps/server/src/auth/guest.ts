import { GUEST_LINK_TTL_AFTER_MEET_MS, GUEST_TOKEN_BYTES } from '@bitemap/shared';
import { createHash, randomBytes } from 'node:crypto';

import type { DbHandle } from '../db';

/** The guest cookie's name (`architecture.md` §5). */
export const GUEST_COOKIE = 'bm_gst';

/**
 * Creates a guest link token: `GUEST_TOKEN_BYTES` random bytes as base64url,
 * plus the sha256 hex stored in `meal_guests.token_hash`.
 */
export function newGuestToken(): { token: string; tokenHash: string } {
  const token = randomBytes(GUEST_TOKEN_BYTES).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  return { token, tokenHash };
}

/**
 * Resolves a guest cookie to its meal while the link is still live: the meal
 * is `choosing`/`decided`/`done` and `now < meet_at + GUEST_LINK_TTL_AFTER_MEET_MS`.
 */
export function resolveGuest(
  h: DbHandle,
  token: string,
  now: number,
): { guestId: string; mealId: string } | null {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const row = h.sqlite
    .prepare(
      `SELECT mg.id AS guest_id, mg.meal_id AS meal_id, m.state AS state, m.meet_at AS meet_at
         FROM meal_guests mg
         JOIN meals m ON m.id = mg.meal_id
        WHERE mg.token_hash = ?`,
    )
    .get(tokenHash) as
    { guest_id: string; meal_id: string; state: string; meet_at: number } | undefined;

  if (row === undefined) return null;
  if (row.state !== 'choosing' && row.state !== 'decided' && row.state !== 'done') return null;
  if (now >= row.meet_at + GUEST_LINK_TTL_AFTER_MEET_MS) return null;
  return { guestId: row.guest_id, mealId: row.meal_id };
}
