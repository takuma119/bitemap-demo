import type { DbHandle } from '../db';

/** The guest cookie's name (`architecture.md` §5). */
export const GUEST_COOKIE = 'bm_gst';

/**
 * Creates a guest link token: `GUEST_TOKEN_BYTES` random bytes as base64url,
 * plus the sha256 hex stored in `meal_guests.token_hash`.
 */
export function newGuestToken(): { token: string; tokenHash: string } {
  throw new Error('not implemented');
}

/**
 * Resolves a guest cookie to its meal while the link is still live: the meal
 * is `choosing`/`decided` and `now < meet_at + GUEST_LINK_TTL_AFTER_MEET_MS`.
 */
export function resolveGuest(
  h: DbHandle,
  token: string,
  now: number,
): { guestId: string; mealId: string } | null {
  void h;
  void token;
  void now;
  throw new Error('not implemented');
}
