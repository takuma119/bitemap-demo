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
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.remove());
  document.getElementById('bm-status-bar-strip')?.remove();
  document.body.style.backgroundColor = '';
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

function installTintStrip(): HTMLElement {
  const strip = document.createElement('div');
  strip.id = 'bm-status-bar-strip';
  strip.setAttribute('data-safari-tint-strip', '1');
  strip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(strip);
  return strip;
}

function tintStrip(): HTMLElement {
  const strip = document.getElementById('bm-status-bar-strip');
  if (strip === null) throw new Error('missing #bm-status-bar-strip element');
  return strip;
}

function tintMeta(): HTMLMetaElement {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"][data-bm-theme-tint="1"]',
  );
  if (meta === null) throw new Error('missing runtime theme-color meta');
  return meta;
}

const LIGHT_RGB = 'rgb(242, 236, 226)';
const DARK_RGB = 'rgb(25, 33, 37)';
const LIGHT_HEX = '#f2ece2';
const DARK_HEX = '#192125';

describe('Safari 26 status bar tint', () => {
  it('does not render a strip when none exists under document.body', () => {
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(document.getElementById('bm-status-bar-strip')).toBeNull();
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
  });

  it('syncs the light background-color inline onto a strip under document.body', () => {
    const strip = installTintStrip();
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(strip.parentElement).toBe(document.body);
    expect(tintStrip().style.backgroundColor).toBe(LIGHT_RGB);
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
  });

  it('updates the strip, body background and meta on light ↔ dark', () => {
    installTintStrip();
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(tintStrip().style.backgroundColor).toBe(LIGHT_RGB);
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);

    fireEvent.click(screen.getByRole('button', { name: 'dark' }));

    expect(tintStrip().style.backgroundColor).toBe(DARK_RGB);
    expect(document.body.style.backgroundColor).toBe(DARK_RGB);
    expect(tintMeta().getAttribute('content')).toBe(DARK_HEX);

    fireEvent.click(screen.getByRole('button', { name: 'light' }));

    expect(tintStrip().style.backgroundColor).toBe(LIGHT_RGB);
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
  });

  it('follows useForceDark(true) and its release', () => {
    installTintStrip();
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <ForcedHarness />
      </ThemeProvider>,
    );

    expect(tintStrip().style.backgroundColor).toBe(DARK_RGB);
    expect(document.body.style.backgroundColor).toBe(DARK_RGB);
    expect(tintMeta().getAttribute('content')).toBe(DARK_HEX);

    fireEvent.click(screen.getByRole('button', { name: 'release' }));

    expect(tintStrip().style.backgroundColor).toBe(LIGHT_RGB);
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
  });

  it('keeps a single runtime meta and removes static theme-color tags', () => {
    const staticMeta = document.createElement('meta');
    staticMeta.setAttribute('name', 'theme-color');
    staticMeta.setAttribute('content', '#000000');
    staticMeta.setAttribute('media', '(prefers-color-scheme: light)');
    document.head.appendChild(staticMeta);

    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    const metas = document.querySelectorAll('meta[name="theme-color"]');
    expect(metas).toHaveLength(1);
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
  });

  it('sets the meta content cleanly to the opaque hex with no +fe dance', () => {
    const callbacks: Array<FrameRequestCallback> = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callbacks.push(callback);
        return callbacks.length;
      }),
    );
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn(() => undefined),
    );

    installTintStrip();
    installMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);
    expect(document.body.style.backgroundColor).toBe(LIGHT_RGB);
    expect(tintStrip().style.backgroundColor).toBe(LIGHT_RGB);

    // Draining any captured frame (if a library scheduled one) must never
    // turn the meta into an 8-digit translucent hex.
    act(() => {
      while (callbacks.length > 0) callbacks.shift()?.(0);
    });
    expect(tintMeta().getAttribute('content')).toBe(LIGHT_HEX);

    fireEvent.click(screen.getByRole('button', { name: 'dark' }));
    expect(tintMeta().getAttribute('content')).toBe(DARK_HEX);
    expect(document.body.style.backgroundColor).toBe(DARK_RGB);
    expect(tintStrip().style.backgroundColor).toBe(DARK_RGB);

    act(() => {
      while (callbacks.length > 0) callbacks.shift()?.(0);
    });
    expect(tintMeta().getAttribute('content')).toBe(DARK_HEX);
  });
});
