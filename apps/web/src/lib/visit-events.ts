/**
 * Tiny in-process registry for visit updates (from both `presence.update`
 * responses and `visit` SSE events). `MapNavScreen` listens for `dwelling` at
 * its destination to open `/map-arrive?visit=<visitId>`.
 */
export interface VisitUpdate {
  visitId: string;
  placeId: string;
  status: 'dwelling' | 'counted' | 'voided' | 'skipped';
  arrivedAt: number;
  dwellMs: number;
  /** `presence.update` knows these; the SSE event does not (WP5.2). */
  placeName?: string;
  nav?: boolean;
  countedAt?: number | null;
}

type Listener = (visit: VisitUpdate) => void;

const listeners = new Set<Listener>();

export function onVisitUpdate(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitVisitUpdate(visit: VisitUpdate): void {
  for (const listener of [...listeners]) listener(visit);
}
