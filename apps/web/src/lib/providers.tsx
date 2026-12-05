import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { EventStream } from './EventStream';
import { TRPCProvider, trpcClient } from './trpc';

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <EventStream />
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
}
