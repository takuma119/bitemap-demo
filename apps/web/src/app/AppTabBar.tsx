import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext } from 'react';

import { useTRPC } from '../lib/trpc';
import { TabBar } from '../ui';
import type { TabBarProps } from '../ui';
import { useSession } from './useSession';

/**
 * The tab bar with the real 約飯 badge. `useSession` and the badge query both
 * need providers a bare shell test does not mount, so a provider-free tree
 * falls back to the plain bar (no badge) instead of throwing.
 */
export function AppTabBar(props: TabBarProps) {
  const client = useContext(QueryClientContext);
  return client === undefined ? <TabBar {...props} badge={0} /> : <ConnectedTabBar {...props} />;
}

function ConnectedTabBar(props: TabBarProps) {
  const trpc = useTRPC();
  const { ready, session } = useSession();
  const badge = useQuery({
    ...trpc.conversations.badge.queryOptions(),
    enabled: ready && session !== null && session.onboardingDone,
    retry: false,
  });
  return <TabBar {...props} badge={badge.data?.meals ?? 0} />;
}
