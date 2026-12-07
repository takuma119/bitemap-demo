/**
 * Meal domain unions (§8). The server's Drizzle enums mirror these values;
 * shared never imports server code.
 */

export type MealState = 'choosing' | 'decided' | 'done' | 'expired' | 'cancelled';

export type MealMode = 'swipe' | 'fixed';

export type MealDecisionKind = 'unanimous' | 'most' | 'roulette' | 'host' | 'fixed' | 'fallback';

export type MealMemberStatus = 'invited' | 'requested' | 'joined' | 'declined' | 'left' | 'removed';

export type MealMemberRole = 'host' | 'member';

/** Injected HMAC-SHA256: shared has no crypto dependency (L5). */
export type HmacSha256 = (key: string, message: string) => Uint8Array;
