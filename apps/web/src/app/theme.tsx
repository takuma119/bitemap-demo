import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

/** Status bar tint per resolved theme; must match `--c-bg` in tokens.css. */
const THEME_TINT_COLORS = { light: '#f2ece2', dark: '#192125' } as const;

export interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  resolved: ResolvedTheme;
  /** Force dark while a `dark: true` screen is mounted; returns the release function. */
  pushDark: () => () => void;
}

const STORAGE_KEY = 'bm.theme';
const DARK_CLASS = 'dark';
const THEME_QUERY = '(prefers-color-scheme: dark)';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isMode(value: string | null): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readStoredMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isMode(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** DEV-only test hooks: `?parity=1` and `?theme=light|dark`. */
function devQuery(): { parity: boolean; theme: ThemeMode | null } {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return { parity: false, theme: null };
  }
  const params = new URLSearchParams(window.location.search);
  const theme = params.get('theme');
  return {
    parity: params.get('parity') === '1',
    theme: theme === 'light' || theme === 'dark' ? theme : null,
  };
}

// Set the parity token before the first render so captures never see a reflow.
const DEV = devQuery();
if (DEV.parity && typeof document !== 'undefined') {
  document.documentElement.dataset.parity = '1';
}

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(THEME_QUERY).matches;
}

function applyDark(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle(DARK_CLASS, resolved === 'dark');
}

export interface ThemeProviderProps {
  children?: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [mode, setModeState] = useState<ThemeMode>(() => DEV.theme ?? readStoredMode());
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);
  const [forced, setForced] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(THEME_QUERY);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }, []);

  const resolved: ResolvedTheme =
    forced > 0 ? 'dark' : mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  useEffect(() => {
    applyDark(resolved);
  }, [resolved]);

  const tintColor = resolved === 'dark' ? THEME_TINT_COLORS.dark : THEME_TINT_COLORS.light;

  // Safari 26 samples a fixed top element's inline background-color for the
  // status bar tint and watches theme-color changes live. Keep body, the
  // single runtime meta and the "+fe" nudge in sync with the resolved
  // theme so overrides and forced dark always win.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (document.body !== null) document.body.style.backgroundColor = tintColor;

    let meta: HTMLMetaElement | null = null;
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((candidate) => {
      if (candidate.hasAttribute('data-bm-theme-tint') && meta === null) {
        meta = candidate;
      } else {
        candidate.remove();
      }
    });
    if (meta === null) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      meta.setAttribute('data-bm-theme-tint', '1');
      document.head.appendChild(meta);
    }
    const tintMeta: HTMLMetaElement = meta;
    tintMeta.setAttribute('content', tintColor);

    let innerFrame = 0;
    const outerFrame = window.requestAnimationFrame(() => {
      tintMeta.setAttribute('content', `${tintColor}fe`);
      innerFrame = window.requestAnimationFrame(() => {
        tintMeta.setAttribute('content', tintColor);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame !== 0) window.cancelAnimationFrame(innerFrame);
    };
  }, [tintColor]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* private mode or a storage quota: the in-memory choice still applies */
    }
  }, []);

  const pushDark = useCallback(() => {
    setForced((count) => count + 1);
    return () => setForced((count) => Math.max(0, count - 1));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, setMode, resolved, pushDark }),
    [mode, setMode, resolved, pushDark],
  );

  return (
    <ThemeContext.Provider value={value}>
      {!DEV.parity ? (
        <div
          aria-hidden="true"
          data-safari-tint-strip="1"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            height: 'max(env(safe-area-inset-top), 6px)',
            backgroundColor: tintColor,
            pointerEvents: 'none',
            zIndex: 2147483647,
          }}
        />
      ) : null}
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error('useTheme must be used inside <ThemeProvider>');
  return value;
}

/**
 * A screen with `dark: true` (map-night) forces dark for as long as it is
 * mounted. The provider owns the class, so unmounting restores whatever the
 * user's own mode resolved to.
 */
export function useForceDark(force: boolean): void {
  const { pushDark } = useTheme();
  useEffect(() => {
    if (!force) return undefined;
    return pushDark();
  }, [force, pushDark]);
}
