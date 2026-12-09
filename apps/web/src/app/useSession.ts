import { useEffect, useState } from 'react';

export interface SessionSummary {
  userId: string;
  role: string;
  onboardingDone: boolean;
}

interface SessionState {
  /** False until the first request settles (or fails). */
  ready: boolean;
  session: SessionSummary | null;
}

type Subscriber = (next: SessionSummary | null) => void;

/**
 * Live `useSession()` hooks. `ScreenFrame` stays mounted across SPA route
 * changes, so its fetch effect only runs once; logout and account deletion
 * push the new value through this set instead of relying on a refetch.
 */
const subscribers = new Set<Subscriber>();

/**
 * Last resolved session, kept at module scope so a screen that mounts after
 * navigation renders the warm value immediately instead of flashing
 * `ready: false`. Mounts still refresh it in the background (deduped), which
 * also picks up a session minted by the onboarding flow in this tab.
 */
let cachedState: SessionState = { ready: false, session: null };
let inFlight: Promise<SessionSummary | null> | null = null;
let generation = 0;

function applySession(session: SessionSummary | null): void {
  cachedState = { ready: true, session };
  for (const notify of subscribers) notify(session);
}

/** Notifies every mounted `useSession()` of a new session value. */
export function setSessionState(next: SessionSummary | null): void {
  generation += 1;
  applySession(next);
}

/** Test helper: forget the cached session and any in-flight request. */
export function resetSessionCacheForTest(): void {
  generation += 1;
  cachedState = { ready: false, session: null };
  inFlight = null;
  subscribers.clear();
}

function fetchSession(): Promise<SessionSummary | null> {
  if (inFlight !== null) return inFlight;
  const gen = generation;
  inFlight = fetch('/api/trpc/auth.session')
    .then(async (response) => {
      if (!response.ok) return null;
      const body = (await response.json()) as { result?: { data?: SessionSummary | null } };
      return body.result?.data ?? null;
    })
    .catch(() => null)
    .then((session) => {
      inFlight = null;
      if (gen === generation) applySession(session);
      return session;
    });
  return inFlight;
}

/**
 * Reads `auth.session` with a plain GET rather than the tRPC hook, so the
 * route guard also works in the shell's provider-free unit tests. A response
 * failure means "anonymous": the guard simply stays out of the way.
 */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>(() => cachedState);

  useEffect(() => {
    const notify: Subscriber = (next) => setState({ ready: true, session: next });
    subscribers.add(notify);
    // Warm mounts already hold the cached value; this refresh keeps it honest
    // after login/logout in the same tab. Concurrent mounts share one request.
    void fetchSession();
    return () => {
      subscribers.delete(notify);
    };
  }, []);

  return state;
}
