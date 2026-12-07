/**
 * A tiny in-process registry for `meal.decided` (WP4.3): the deck screens
 * (WP4.4) subscribe to route themselves to the winner or the roulette, while
 * the event router keeps ownership of cache invalidation.
 */
import type { ServerEvent } from '@bitemap/server';

type MealDecidedEvent = Extract<ServerEvent, { type: 'meal.decided' }>;

type Listener = (event: MealDecidedEvent) => void;

const listeners = new Set<Listener>();

/** Subscribes to `meal.decided`; returns the unsubscribe function. */
export function onMealDecided(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Delivers one `meal.decided` event to every current listener. */
export function emitMealDecided(event: MealDecidedEvent): void {
  for (const listener of [...listeners]) listener(event);
}
