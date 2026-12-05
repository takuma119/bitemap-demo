import type { DbHandle } from '../db';

/** Noon on Monday 2026-12-07 in Taipei, the instant the v5 prototype shows. */
export const PARITY_NOW_MS = Date.parse('2026-12-07T12:08:00+08:00');

/** Fixed demo positions for the prototype's cast. */
export const PARITY_POSITIONS: Record<
  'me' | 'azhe' | 'mei' | 'mia' | 'egg' | 'boba' | 'tomato',
  { lat: number; lng: number }
> = {} as Record<
  'me' | 'azhe' | 'mei' | 'mia' | 'egg' | 'boba' | 'tomato',
  { lat: number; lng: number }
>;

/** The v5 world: people, places, meals, chats and invites at fixed times. */
export function seedParity(h: DbHandle): void {
  void h;
  throw new Error('not implemented');
}
