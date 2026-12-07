/**
 * `precise.active`: my running share plus the friends' shares I may see
 * (`rules.md` §3.7). Polls at the snapshot cadence while a map screen is
 * visible; SSE `precise` events patch the cache immediately (lib/events.ts).
 */
import { PRESENCE_SNAPSHOT_POLL_MS, type PreciseMine, type PreciseVisible } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';

import { ALL_SCREENS, isMapScreen } from '../app/screens';
import { useTRPC } from '../lib/trpc';

/** Stable empty array so marker effects do not re-run on every render. */
export const NO_PRECISE_SHARES: readonly PreciseVisible[] = [];

/** True while the current route draws a map. */
export function useMapVisible(): boolean {
  const location = useLocation();
  const screenId = ALL_SCREENS.find((screen) => screen.path === location.pathname)?.id;
  return screenId !== undefined && isMapScreen(screenId);
}

export function usePreciseShares(enabled: boolean): {
  mine: PreciseMine | null;
  visible: readonly PreciseVisible[];
} {
  const trpc = useTRPC();
  const query = useQuery({
    ...trpc.precise.active.queryOptions(),
    enabled,
    retry: false,
    refetchInterval: PRESENCE_SNAPSHOT_POLL_MS,
    refetchIntervalInBackground: false,
  });

  const mine = enabled ? (query.data?.mine ?? null) : null;
  const visible = enabled ? (query.data?.visible ?? NO_PRECISE_SHARES) : NO_PRECISE_SHARES;
  return { mine, visible };
}

/** Drops the shares whose `endsAt` has passed, re-rendering on their expiry. */
export function useLivePreciseShares(
  visible: readonly PreciseVisible[],
): readonly PreciseVisible[] {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let next = Number.POSITIVE_INFINITY;
    for (const share of visible) {
      if (share.endsAt > now && share.endsAt < next) next = share.endsAt;
    }
    if (!Number.isFinite(next)) return undefined;
    const delay = Math.max(0, next - Date.now() + 50);
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(delay, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [visible, now]);

  return useMemo(() => visible.filter((share) => share.endsAt > now), [visible, now]);
}
