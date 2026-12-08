import { useQueryClient } from '@tanstack/react-query';
import { useSubscription } from '@trpc/tanstack-react-query';
import { useMemo } from 'react';
import type { ReactNode } from 'react';

import { createEventRouter, dispatchStreamEvent } from './events';
import { useTRPC } from './trpc';
import { useViewer } from './useViewer';

/**
 * Opens the one SSE stream per tab once a user or guest session exists, and
 * dispatches events. The stream is keyed by the viewer so an anon → guest or
 * guest → user change reconnects with the new cookie instead of keeping the
 * old identity's subscription.
 */
export function EventStream(): ReactNode {
  const viewer = useViewer();
  const identity =
    viewer.kind === 'user'
      ? `u:${viewer.userId}`
      : viewer.kind === 'guest'
        ? `g:${viewer.mealId}:${viewer.nickname}`
        : null;
  if (identity === null) return null;
  return <StreamForViewer key={identity} />;
}

/** The subscription itself; mounted once per viewer identity. */
function StreamForViewer(): null {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const router = useMemo(() => createEventRouter(queryClient), [queryClient]);

  useSubscription(
    trpc.events.stream.subscriptionOptions(
      {},
      {
        onData: (event) => {
          if (isDebugLogging()) {
            const entry: { id: string; type: string; n?: number } = {
              id: event.id,
              type: event.data.type,
            };
            if (event.data.type === 'debug') entry.n = event.data.n;
            (window.__bmEvents ??= []).push(entry);
          }
          // Guarded: a throwing handler would close the whole SSE stream.
          dispatchStreamEvent(router, event.data);
        },
      },
    ),
  );

  return null;
}

function isDebugLogging(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return globalThis.localStorage?.getItem('bm.debugEvents') === '1';
  } catch {
    return false;
  }
}
