import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSubscription } from '@trpc/tanstack-react-query';
import { useMemo } from 'react';

import { createEventRouter } from './events';
import { useTRPC } from './trpc';

/** Opens the one SSE stream per tab once a session exists, and dispatches events. */
export function EventStream(): null {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const router = useMemo(() => createEventRouter(queryClient), [queryClient]);
  // Gate the stream on the same session query the route guard uses, so a
  // logout that clears the cache drops the subscription before it reconnects.
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const userId = session.data?.userId ?? null;

  useSubscription(
    trpc.events.stream.subscriptionOptions(
      {},
      {
        enabled: userId !== null,
        onData: (event) => {
          if (isDebugLogging()) {
            const entry: { id: string; type: string; n?: number } = {
              id: event.id,
              type: event.data.type,
            };
            if (event.data.type === 'debug') entry.n = event.data.n;
            (window.__bmEvents ??= []).push(entry);
          }
          router.dispatch(event.data);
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
