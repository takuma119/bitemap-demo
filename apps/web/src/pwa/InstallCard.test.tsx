import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  INSTALL_DISMISS_MS,
  resetInstallStateForTest,
  setDeferredInstallPromptForTest,
  type BeforeInstallPromptEvent,
} from './install';
import { InstallCard } from './InstallCard';

function makePromptEvent(): BeforeInstallPromptEvent {
  const ev = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
  ev.prompt = vi.fn(() => Promise.resolve());
  ev.userChoice = Promise.resolve({ outcome: 'accepted' });
  return ev;
}

describe('InstallCard', () => {
  beforeEach(() => {
    localStorage.clear();
    resetInstallStateForTest();
  });

  afterEach(() => {
    localStorage.clear();
    resetInstallStateForTest();
  });

  it('shows when beforeinstallprompt is available and hides after 安裝 calls prompt()', async () => {
    const ev = makePromptEvent();
    setDeferredInstallPromptForTest(ev);

    render(<InstallCard />);
    expect(screen.getByText('把 BiteMap 加到主畫面')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '安裝' }));
      await Promise.resolve();
    });

    expect(ev.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('把 BiteMap 加到主畫面')).not.toBeInTheDocument();
  });

  it('hides on ✕ for 14 days across remounts and reappears after 14 days + 1 ms', () => {
    let now = 1_700_000_000_000;
    const ev = makePromptEvent();
    setDeferredInstallPromptForTest(ev);

    const { unmount } = render(<InstallCard options={{ now: () => now }} />);
    expect(screen.getByText('把 BiteMap 加到主畫面')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '關閉' }));
    expect(screen.queryByText('把 BiteMap 加到主畫面')).not.toBeInTheDocument();
    unmount();

    // Still hidden at 14 days exact
    now += INSTALL_DISMISS_MS;
    const remount1 = render(<InstallCard options={{ now: () => now }} />);
    expect(screen.queryByText('把 BiteMap 加到主畫面')).not.toBeInTheDocument();
    remount1.unmount();

    // Shown at 14 days + 1 ms
    now += 1;
    render(<InstallCard options={{ now: () => now }} />);
    expect(screen.getByText('把 BiteMap 加到主畫面')).toBeInTheDocument();
  });

  it('never shows when running in standalone mode', () => {
    setDeferredInstallPromptForTest(makePromptEvent());
    const standaloneWin = {
      matchMedia: () => ({ matches: true }) as MediaQueryList,
      navigator: { userAgent: 'Mozilla/5.0' } as Navigator,
      localStorage,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    };

    render(<InstallCard options={{ win: standaloneWin }} />);
    expect(screen.queryByText('把 BiteMap 加到主畫面')).not.toBeInTheDocument();
  });
});
