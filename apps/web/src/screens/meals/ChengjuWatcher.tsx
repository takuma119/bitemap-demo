/**
 * App-shell watcher that opens `/chengju?id=<mealId>` whenever:
 * 1. A `meal.chengju` realtime event arrives for a meal where I arrived and
 *    haven't seen the sheet yet; or
 * 2. On app start (signed in, onboarding done), `meals.listMine` contains an
 *    unseen `done` meal where I arrived and `meetAt` is within the last 24 h.
 */
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { consumeChengju, pickMissedChengju, usePendingChengju } from '../../lib/chengjuQueue';
import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';

export function ChengjuWatcher(): ReactNode {
  const pendingMealId = usePendingChengju();
  const location = useLocation();
  const navigate = useNavigate();
  const { ready, session } = useSession();
  const trpc = useTRPC();
  const parity = isParity();
  const checkedMissedRef = useRef(false);

  const canCheckMissed = !parity && ready && session !== null && session.onboardingDone;
  const listMine = useQuery({
    ...trpc.meals.listMine.queryOptions({ limit: 50 }),
    enabled: canCheckMissed,
    staleTime: 60_000,
    retry: false,
  });

  // Live `meal.chengju` event.
  useEffect(() => {
    if (parity || pendingMealId === null) return;
    consumeChengju(pendingMealId);
    const currentId =
      location.pathname === '/chengju' ? new URLSearchParams(location.search).get('id') : null;
    if (currentId === pendingMealId) return;
    void navigate(`/chengju?id=${encodeURIComponent(pendingMealId)}`);
  }, [parity, pendingMealId, location.pathname, location.search, navigate]);

  // Missed 成局 check once on app start.
  useEffect(() => {
    if (!canCheckMissed || checkedMissedRef.current || listMine.data === undefined) return;
    checkedMissedRef.current = true;
    if (location.pathname === '/chengju') return;
    const missedId = pickMissedChengju(listMine.data.items, Date.now());
    if (missedId !== null) {
      void navigate(`/chengju?id=${encodeURIComponent(missedId)}`);
    }
  }, [canCheckMissed, listMine.data, location.pathname, navigate]);

  return null;
}
