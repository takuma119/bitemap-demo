/**
 * Tiny external store for active walking navigation (`screens.md` map-nav,
 * `rules.md` §10–11.1). `MapHost` reads it to tag `presence.update` with
 * `navPlaceId` and tighten the presence cadence; `map-arrive` clears it once
 * it takes over.
 */
import type { NavRouteOutput } from '@bitemap/shared';
import { useSyncExternalStore } from 'react';

export interface NavState {
  placeId: string;
  placeName: string;
  mealId: string | null;
  route: NavRouteOutput | null;
  startedAt: number;
}

type Listener = () => void;

let current: NavState | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getNavState(): NavState | null {
  return current;
}

export function setNavState(next: NavState | null): void {
  if (
    current !== null &&
    next !== null &&
    current.placeId === next.placeId &&
    current.placeName === next.placeName &&
    current.mealId === next.mealId &&
    current.route === next.route &&
    current.startedAt === next.startedAt
  ) {
    return;
  }
  if (current === null && next === null) return;
  current = next;
  emit();
}

export function clearNavState(): void {
  if (current === null) return;
  current = null;
  emit();
}

export function subscribeNavState(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNavState(): NavState | null {
  return useSyncExternalStore(subscribeNavState, getNavState, getNavState);
}
