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

/** Notifies every mounted `useSession()` of a new session value. */
export function setSessionState(next: SessionSummary | null): void {
  for (const notify of subscribers) notify(next);
}

/**
 * Reads `auth.session` with a plain GET rather than the tRPC hook, so the
 * route guard also works in the shell's provider-free unit tests. A response
 * failure means "anonymous": the guard simply stays out of the way.
 */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ ready: false, session: null });

  useEffect(() => {
    let alive = true;
    const notify: Subscriber = (next) => setState({ ready: true, session: next });
    subscribers.add(notify);
    fetch('/api/trpc/auth.session')
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { result?: { data?: SessionSummary | null } };
        return body.result?.data ?? null;
      })
      .then((session) => {
        if (alive) setState({ ready: true, session });
      })
      .catch(() => {
        if (alive) setState({ ready: true, session: null });
      });
    return () => {
      alive = false;
      subscribers.delete(notify);
    };
  }, []);

  return state;
}
