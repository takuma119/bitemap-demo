/**
 * The one client-side copy of the active visit (WP5.2). It is fed by
 * `presence.update` results, `visit` SSE events and `stamps.current` on app
 * start, so the watcher, the map host and the stamp screens all read the same
 * status instead of each keeping its own.
 */
import { useSyncExternalStore } from 'react';

import type { VisitStatus, VisitSummary, VisitMethod, VoidReason } from '@bitemap/shared';

import { onVisitUpdate } from '../../lib/visit-events';

/** The subset of a visit update the store merges. */
export interface VisitUpdateLike {
  visitId: string;
  status: VisitStatus;
  placeId?: string;
  arrivedAt?: number;
  dwellMs?: number;
  placeName?: string;
  nav?: boolean;
  countedAt?: number | null;
}

export interface VisitRecord {
  visitId: string;
  placeId: string;
  placeName: string;
  status: VisitStatus;
  arrivedAt: number;
  dwellMs: number;
  pressed: boolean;
  countedAt: number | null;
  method: VisitMethod | null;
  nav: boolean;
  voidReason: VoidReason | null;
}

export interface VisitStoreState {
  visits: Readonly<Record<string, VisitRecord>>;
  /** Visits the user asked to be told about when they count. */
  notify: Readonly<Record<string, boolean>>;
  /** The most recently entered visit; kept after it ends so the watcher reacts. */
  activeVisitId: string | null;
}

const EMPTY: VisitStoreState = { visits: {}, notify: {}, activeVisitId: null };

let state: VisitStoreState = EMPTY;
const listeners = new Set<() => void>();

function emit(next: VisitStoreState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

export function getVisitState(): VisitStoreState {
  return state;
}

export function subscribeVisits(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The visit the watcher follows, or null before any visit exists. */
export function activeVisit(current: VisitStoreState): VisitRecord | null {
  if (current.activeVisitId === null) return null;
  return current.visits[current.activeVisitId] ?? null;
}

function sameRecord(a: VisitRecord | undefined, b: VisitRecord): boolean {
  return (
    a !== undefined &&
    a.placeId === b.placeId &&
    a.placeName === b.placeName &&
    a.status === b.status &&
    a.arrivedAt === b.arrivedAt &&
    a.dwellMs === b.dwellMs &&
    a.pressed === b.pressed &&
    a.countedAt === b.countedAt &&
    a.method === b.method &&
    a.nav === b.nav &&
    a.voidReason === b.voidReason
  );
}

function setVisit(record: VisitRecord): void {
  const previous = state.visits[record.visitId];
  const activeVisitId = record.status === 'dwelling' ? record.visitId : state.activeVisitId;
  if (sameRecord(previous, record) && activeVisitId === state.activeVisitId) return;
  emit({
    ...state,
    visits: { ...state.visits, [record.visitId]: record },
    activeVisitId,
  });
}

/** Records a full `VisitSummary` (presence.update, stamps.visit, stamps.current). */
export function recordVisit(summary: VisitSummary): void {
  setVisit({
    visitId: summary.visitId,
    placeId: summary.placeId,
    placeName: summary.placeName,
    status: summary.status,
    arrivedAt: summary.arrivedAt,
    dwellMs: summary.dwellMs,
    pressed: summary.pressed,
    countedAt: summary.countedAt,
    method: summary.method,
    nav: summary.nav,
    voidReason: summary.voidReason,
  });
}

/**
 * Merges one update from `visit-events` (a `presence.update` result or a
 * `visit` SSE event). The SSE event carries no place name or nav flag, so the
 * fields merge with whatever an earlier update stored.
 */
export function recordVisitEvent(event: VisitUpdateLike): void {
  if (typeof event.visitId !== 'string' || typeof event.status !== 'string') return;
  const previous = state.visits[event.visitId];
  const noPayload = typeof event.placeId !== 'string' && typeof event.arrivedAt !== 'number';
  if (previous === undefined && noPayload) return;
  setVisit({
    visitId: event.visitId,
    placeId: typeof event.placeId === 'string' ? event.placeId : (previous?.placeId ?? ''),
    placeName: typeof event.placeName === 'string' ? event.placeName : (previous?.placeName ?? ''),
    status: event.status,
    arrivedAt: typeof event.arrivedAt === 'number' ? event.arrivedAt : (previous?.arrivedAt ?? 0),
    dwellMs: typeof event.dwellMs === 'number' ? event.dwellMs : (previous?.dwellMs ?? 0),
    pressed: previous?.pressed ?? false,
    countedAt:
      typeof event.countedAt === 'number'
        ? event.countedAt
        : event.countedAt === null
          ? null
          : (previous?.countedAt ?? null),
    method: previous?.method ?? null,
    nav: typeof event.nav === 'boolean' ? event.nav : (previous?.nav ?? false),
    voidReason: previous?.voidReason ?? null,
  });
}

// Every `presence.update` response and `visit` stream event arrives here.
onVisitUpdate(recordVisitEvent);

/** Remembers 乾了叫我 for a visit; the watcher clears it once it toasted. */
export function markNotifyWhenCounted(visitId: string): void {
  if (state.notify[visitId] === true) return;
  emit({ ...state, notify: { ...state.notify, [visitId]: true } });
}

export function isNotifyWhenCounted(visitId: string): boolean {
  return state.notify[visitId] === true;
}

/** Forgets 乾了叫我 after the watcher acted on it (one toast per request). */
export function consumeNotify(visitId: string): void {
  if (state.notify[visitId] !== true) return;
  const notify = { ...state.notify };
  delete notify[visitId];
  emit({ ...state, notify });
}

/** Test and sign-out helper. */
export function resetVisits(): void {
  emit(EMPTY);
}

export function useVisitStore(): VisitStoreState {
  return useSyncExternalStore(subscribeVisits, getVisitState, getVisitState);
}
