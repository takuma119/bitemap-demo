import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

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

  // Dev-only: the iPhone preview shell (src/dev-phone) drives the theme from
  // outside the iframe. It writes the shared `bm.theme` key (heard here via
  // the cross-document `storage` event) and posts a `bm:set-theme` message
  // for the immediate case. Production builds drop both listeners.
  useEffect(() => {
    if (!import.meta.env.DEV || typeof window === 'undefined') return undefined;
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; mode?: unknown } | null;
      if (data?.type !== 'bm:set-theme') return;
      if (data.mode === 'light' || data.mode === 'dark' || data.mode === 'system') {
        setMode(data.mode);
      }
    };
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== STORAGE_KEY) return;
      if (isMode(event.newValue)) setModeState(event.newValue);
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
    };
  }, [setMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, setMode, resolved, pushDark }),
    [mode, setMode, resolved, pushDark],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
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
