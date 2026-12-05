import {
  createTRPCClient,
  httpBatchLink,
  httpSubscriptionLink,
  splitLink,
  type TRPCLink,
} from '@trpc/client';
import { createTRPCContext } from '@trpc/tanstack-react-query';

import type { AppRouter } from '@bitemap/server';

export const { TRPCProvider, useTRPC, useTRPCClient } = createTRPCContext<AppRouter>();

/**
 * The app's link chain, injectable so tests can swap in stub terminating
 * links. Subscriptions go to the SSE link; everything else is batched.
 */
export function createAppLinks(options: {
  subscription: TRPCLink<AppRouter>;
  batch: TRPCLink<AppRouter>;
}): TRPCLink<AppRouter>[] {
  return [
    splitLink({
      condition: (op) => op.type === 'subscription',
      true: options.subscription,
      false: options.batch,
    }),
  ];
}

export const trpcClient = createTRPCClient<AppRouter>({
  links: createAppLinks({
    subscription: httpSubscriptionLink<AppRouter, typeof EventSource>({ url: '/api/trpc' }),
    batch: httpBatchLink<AppRouter>({ url: '/api/trpc' }),
  }),
});
