import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeProvider, useForceDark, useTheme } from './theme';

interface MediaMock {
  matches: boolean;
  media: string;
  onchange: null;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  addListener: ReturnType<typeof vi.fn>;
  removeListener: ReturnType<typeof vi.fn>;
  dispatchEvent: () => boolean;
}

let mql: MediaMock;
let listeners: Array<(event: MediaQueryListEvent) => void>;

function installMatchMedia(matches: boolean) {
  listeners = [];
  mql = {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.push(listener);
    }),
    removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners = listeners.filter((entry) => entry !== listener);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => true,
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mql),
  );
}

function Probe() {
  const { mode, setMode, resolved } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolved}</span>
      <button type="button" onClick={() => setMode('system')}>
        system
      </button>
      <button type="button" onClick={() => setMode('light')}>
        light
      </button>
      <button type="button" onClick={() => setMode('dark')}>
        dark
      </button>
    </div>
  );
}

function ForcedScreen({ force }: { force: boolean }) {
  useForceDark(force);
  return <span data-testid="forced">{force ? 'dark' : 'normal'}</span>;
}

function ForcedHarness() {
  const [force, setForce] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setForce(false)}>
        release
      </button>
      <ForcedScreen force={force} />
    </>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = '';
  delete document.documentElement.dataset.parity;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ThemeProvider', () => {
  it('defaults to system and follows matchMedia change events live', () => {
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement).not.toHaveClass('dark');

    act(() => {
      mql.matches = true;
      for (const listener of listeners) listener({ matches: true } as MediaQueryListEvent);
    });

    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('persists an explicit mode and applies the dark class', () => {
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'dark' }));
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(window.localStorage.getItem('bm.theme')).toBe('dark');
    expect(document.documentElement).toHaveClass('dark');

    fireEvent.click(screen.getByRole('button', { name: 'light' }));
    expect(window.localStorage.getItem('bm.theme')).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('lets a forced-dark screen restore the previous class on unmount', () => {
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <ForcedHarness />
      </ThemeProvider>,
    );

    expect(document.documentElement).toHaveClass('dark');

    fireEvent.click(screen.getByRole('button', { name: 'release' }));

    expect(screen.getByTestId('forced')).toHaveTextContent('normal');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('removes the matchMedia listener on unmount', () => {
    installMatchMedia(false);
    const { unmount } = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(mql.removeEventListener).not.toHaveBeenCalled();
    unmount();
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
