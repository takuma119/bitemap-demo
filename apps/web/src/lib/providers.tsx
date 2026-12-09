import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TRPCClientError } from '@trpc/client';
import { useState, type ReactNode } from 'react';

import { setSessionState } from '../app/useSession';
import { EventStream } from './EventStream';
import { TRPCProvider, trpcClient } from './trpc';

let onUnauthorizedHandler: (() => void) | null = null;

/** Registers the router redirect used when a signed-in user's session is revoked (401). */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

function isUnauthorizedError(error: unknown): boolean {
  if (!(error instanceof TRPCClientError)) return false;
  const data = error.data as { code?: unknown } | undefined;
  return data?.code === 'UNAUTHORIZED';
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => {
    let handling401 = false;
    const handleUnauthorized = (error: unknown) => {
      if (handling401 || !isUnauthorizedError(error)) return;
      handling401 = true;
      void client.cancelQueries().then(() => {
        client.clear();
        setSessionState(null);
        onUnauthorizedHandler?.();
        handling401 = false;
      });
    };

    const client = new QueryClient({
      queryCache: new QueryCache({ onError: handleUnauthorized }),
      mutationCache: new MutationCache({ onError: handleUnauthorized }),
      defaultOptions: {
        queries: {
          // SSE handlers already patch/invalidate live queries, so a short
          // stale window keeps tab/back navigation instant without going stale.
          staleTime: 30_000,
          gcTime: 10 * 60_000,
          refetchOnWindowFocus: false,
          retry: 1,
        },
      },
    });
    return client;
  });

  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <EventStream />
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
}
