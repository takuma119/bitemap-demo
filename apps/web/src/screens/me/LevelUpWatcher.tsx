/**
 * App-shell watcher that opens `/levelup` whenever a level-up is queued and
 * the user is not inside a blocking flow (`map-arrive`, `stamp`, `stamp-dry`,
 * `chengju`, `levelup`).
 */
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { ALL_SCREENS } from '../../app/screens';
import { LEVEL_UP_BLOCKED_SCREENS, useLevelUpQueue } from '../../lib/levelUpQueue';

function screenOf(pathname: string): string | null {
  return ALL_SCREENS.find((screen) => screen.path === pathname)?.id ?? null;
}

export function LevelUpWatcher(): ReactNode {
  const queue = useLevelUpQueue();
  const location = useLocation();
  const navigate = useNavigate();

  const screen = screenOf(location.pathname);
  const blocked = screen !== null && LEVEL_UP_BLOCKED_SCREENS.has(screen);
  const hasPending = queue.length > 0;

  useEffect(() => {
    if (!hasPending || blocked) return;
    void navigate('/levelup');
  }, [hasPending, blocked, navigate]);

  return null;
}
