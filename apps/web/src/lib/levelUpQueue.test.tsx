import { act, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LEVEL_UP_BLOCKED_SCREENS,
  clearLevelUpQueue,
  dequeueLevelUp,
  enqueueLevelUp,
  getLevelUpQueue,
  peekLevelUp,
} from './levelUpQueue';
import { LevelUpWatcher } from '../screens/me/LevelUpWatcher';

describe('levelUpQueue', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    clearLevelUpQueue();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    clearLevelUpQueue();
  });

  it('enqueues, deduplicates by level, and dequeues in FIFO order', () => {
    enqueueLevelUp({ level: 3, rewards: ['acc:chopsticks'] });
    enqueueLevelUp({ level: 3, rewards: ['acc:scarf'] }); // duplicate level ignored
    enqueueLevelUp({ level: 4, rewards: [] });

    expect(getLevelUpQueue()).toEqual([
      { level: 3, rewards: ['acc:chopsticks'] },
      { level: 4, rewards: [] },
    ]);
    expect(peekLevelUp()).toEqual({ level: 3, rewards: ['acc:chopsticks'] });

    expect(dequeueLevelUp()).toEqual({ level: 3, rewards: ['acc:chopsticks'] });
    expect(dequeueLevelUp()).toEqual({ level: 4, rewards: [] });
    expect(dequeueLevelUp()).toBeNull();
    expect(peekLevelUp()).toBeNull();
  });

  it('persists across a module reload via sessionStorage', async () => {
    enqueueLevelUp({ level: 5, rewards: ['hat:ramen'] });
    enqueueLevelUp({ level: 6, rewards: [] });

    vi.resetModules();
    const reloaded = await import('./levelUpQueue');
    expect(reloaded.getLevelUpQueue()).toEqual([
      { level: 5, rewards: ['hat:ramen'] },
      { level: 6, rewards: [] },
    ]);
    reloaded.clearLevelUpQueue();
  });
});

describe('LevelUpWatcher', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    clearLevelUpQueue();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    clearLevelUpQueue();
  });

  const BLOCKED_PATHS: Array<[string, string]> = [
    ['map-arrive', '/map-arrive'],
    ['stamp', '/stamp'],
    ['stamp-dry', '/stamp-dry'],
    ['chengju', '/chengju'],
    ['levelup', '/levelup'],
  ];

  it.each(BLOCKED_PATHS)(
    'does not navigate while on blocked screen %s, then navigates after leaving it',
    async (screenId, path) => {
      expect(LEVEL_UP_BLOCKED_SCREENS.has(screenId)).toBe(true);
      enqueueLevelUp({ level: 7, rewards: [] });

      let currentPath = path;
      let go: ((to: string) => void) | null = null;

      function Probe() {
        const location = useLocation();
        const navigate = useNavigate();
        useEffect(() => {
          currentPath = location.pathname;
        }, [location.pathname]);
        go = (to: string) => void navigate(to);
        return null;
      }

      render(
        <MemoryRouter initialEntries={[path]}>
          <LevelUpWatcher />
          <Probe />
          <Routes>
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>,
      );

      // Stays on the blocked screen.
      await new Promise((r) => setTimeout(r, 20));
      expect(currentPath).toBe(path);

      // Leaving the blocked screen triggers navigation to /levelup.
      act(() => {
        go?.('/');
      });

      await waitFor(() => {
        expect(currentPath).toBe('/levelup');
      });
    },
  );
});
