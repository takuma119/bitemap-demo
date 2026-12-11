/**
 * Dev-only iPhone 17 Pro preview shell (loaded from `main.tsx` behind
 * `import.meta.env.DEV`, so production builds tree-shake this directory out).
 *
 * Shows the real app in a 402 x 874 iframe inside a hardware frame, on a
 * studio backdrop, with floating controls: live API health, current route,
 * theme and zoom toggles, iframe reload, one-click dev sign-in, and a raw
 * (unframed) view. The outer document never mounts the app providers, so
 * the iframe owns the only MapLibre/WebGL context and React tree.
 *
 * Outer <-> iframe sync is same-origin observation: a short interval (plus
 * a MutationObserver on the iframe document) mirrors the iframe route into
 * the outer URL bar via `history.replaceState` and mirrors the resolved
 * theme so the status bar, home indicator and backdrop adapt. Theme
 * changes go the other way by writing the shared `bm.theme` storage key and
 * posting a dev-only `bm:set-theme` message the app's ThemeProvider hears.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import './DevPhoneShell.css';

type ResolvedTheme = 'light' | 'dark';

/** Logical iPhone 17 Pro screen the iframe renders at. */
const SCREEN_WIDTH = 402;
const SCREEN_HEIGHT = 874;
/** Titanium frame thickness around the bezel, per side. */
const FRAME_PADDING = 3;
/** Black bezel thickness around the screen, per side. */
const BEZEL_PADDING = 10;
/** Full chassis box the scaler fits into the stage. */
const PHONE_WIDTH = SCREEN_WIDTH + 2 * (BEZEL_PADDING + FRAME_PADDING);
const PHONE_HEIGHT = SCREEN_HEIGHT + 2 * (BEZEL_PADDING + FRAME_PADDING);

/** One-click dev account (see the README quick start). */
const DEV_PHONE = '0912345678';
const DEV_OTP = '123456';
const DEV_DISPLAY_NAME = '開發者';
const DEV_HANDLE = 'devuser';
const THEME_STORAGE_KEY = 'bm.theme';

/**
 * Liveness poll target. The API has no `/api/healthz` route (only
 * `GET /healthz` on the API port and the tRPC `health.ping` query), so the
 * shell polls `health.ping` through the Vite `/api` proxy: any HTTP failure
 * throws while `tsx watch` restarts the API, and a 200 means it is back.
 */
const HEALTH_URL = '/api/trpc/health.ping';
const HEALTH_POLL_MS = 3_000;
const ROUTE_SYNC_POLL_MS = 300;
const CLOCK_TICK_MS = 15_000;

interface SessionSummary {
  userId: string;
  role: string;
  onboardingDone: boolean;
}

/** Zero-padded local `HH:MM` for the fake iOS status bar. */
function formatClockTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function readStoredTheme(): ResolvedTheme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* storage unavailable: fall through to the OS preference */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Iframe src for a path: same target as the outer URL, plus `dev_phone=1`. */
function iframeSrcFor(pathAndSearch: string): string {
  const url = new URL(pathAndSearch, window.location.href);
  url.searchParams.set('dev_phone', '1');
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Unwraps a tRPC HTTP response into its `result.data`, or throws its code. */
function unwrapTrpc<T>(json: unknown, ok: boolean, status: number): T {
  const body = json as {
    result?: { data?: T };
    error?: { message?: string; data?: { code?: string } };
  } | null;
  if (!ok) {
    throw new Error(body?.error?.data?.code ?? body?.error?.message ?? `HTTP ${status}`);
  }
  if (body?.result?.data === undefined) throw new Error('Unexpected tRPC response');
  return body.result.data;
}

/** GETs a tRPC query on this origin (the shape `useSession` uses). */
async function trpcGet<T>(path: string): Promise<T> {
  const response = await fetch(`/api/trpc/${path}`, {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  });
  const json: unknown = await response.json().catch(() => null);
  return unwrapTrpc<T>(json, response.ok, response.status);
}

/** POSTs a tRPC mutation on this origin with a raw JSON input body. */
async function trpcPost<T>(path: string, input: Record<string, unknown> | null): Promise<T> {
  const response = await fetch(`/api/trpc/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const json: unknown = await response.json().catch(() => null);
  return unwrapTrpc<T>(json, response.ok, response.status);
}

function CellularIcon(): ReactElement {
  return (
    <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true" focusable="false">
      <rect x="0" y="7" width="3" height="5" rx="1" />
      <rect x="5" y="5" width="3" height="7" rx="1" />
      <rect x="10" y="2.5" width="3" height="9.5" rx="1" />
      <rect x="15" y="0" width="3" height="12" rx="1" opacity="0.35" />
    </svg>
  );
}

function WifiIcon(): ReactElement {
  return (
    <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true" focusable="false">
      <path d="M8 10.2 6.9 8.9a1.6 1.6 0 0 1 2.2 0L8 10.2Z" />
      <path d="M3.6 6.2a6.4 6.4 0 0 1 8.8 0l-1.5 1.7a4.3 4.3 0 0 0-5.8 0L3.6 6.2Z" />
      <path d="M1.1 3.4a10 10 0 0 1 13.8 0l-1.5 1.7a8 8 0 0 0-11 0L1.1 3.4Z" />
    </svg>
  );
}

function BatteryIcon(): ReactElement {
  return (
    <svg width="27" height="12" viewBox="0 0 27 12" aria-hidden="true" focusable="false">
      <rect
        x="0.5"
        y="0.5"
        width="22"
        height="11"
        rx="3.5"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.45"
      />
      <rect x="2.5" y="2.5" width="15" height="7" rx="2" />
      <path d="M24.5 4v4a2.2 2.2 0 0 0 0-4Z" opacity="0.45" />
    </svg>
  );
}

type SignInState = 'idle' | 'busy' | 'done' | 'error';

export function DevPhoneShell(): ReactElement {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const themeObserverRef = useRef<MutationObserver | null>(null);
  /** Last outer URL written by route sync (so polls only write on change). */
  const lastOuterUrlRef = useRef<string | null>(null);

  const [iframeSrc] = useState(() =>
    iframeSrcFor(`${window.location.pathname}${window.location.search}${window.location.hash}`),
  );
  const [fitMode, setFitMode] = useState(true);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [routePath, setRoutePath] = useState(window.location.pathname);
  const [theme, setTheme] = useState<ResolvedTheme>(readStoredTheme);
  const [healthy, setHealthy] = useState(false);
  const [clockLabel, setClockLabel] = useState(() => formatClockTime(new Date()));
  const [signInState, setSignInState] = useState<SignInState>('idle');
  const [signInMessage, setSignInMessage] = useState<string | null>(null);

  const scale =
    fitMode && stageSize.width > 0 && stageSize.height > 0
      ? Math.min((stageSize.width - 48) / PHONE_WIDTH, (stageSize.height - 48) / PHONE_HEIGHT)
      : 1;

  const reloadIframe = useCallback(() => {
    const frame = iframeRef.current;
    if (frame === null) return;
    try {
      frame.contentWindow?.location.reload();
    } catch {
      try {
        /* Reassigning the same src reloads a frame whose window is stuck. */
        if (frame.src !== '') frame.src = iframeSrc;
      } catch {
        /* the frame is mid-navigation; the health poll reloads it later */
      }
    }
  }, [iframeSrc]);

  /**
   * Mirrors iframe -> outer: route pill, outer URL bar (without
   * `dev_phone=1`), and the resolved theme. Same-origin reads only; any
   * cross-origin moment while the iframe navigates is skipped.
   */
  const syncFromIframe = useCallback(() => {
    const frameWindow = iframeRef.current?.contentWindow;
    if (frameWindow === null || frameWindow === undefined) return;
    let url: URL;
    try {
      if (frameWindow.location.href === '' || frameWindow.location.href === 'about:blank') return;
      url = new URL(frameWindow.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    setRoutePath(url.pathname);
    url.searchParams.delete('dev_phone');
    const outerUrl = `${url.pathname}${url.search}${url.hash}`;
    if (outerUrl !== lastOuterUrlRef.current) {
      lastOuterUrlRef.current = outerUrl;
      window.history.replaceState(null, '', outerUrl);
    }
    try {
      const docElement = frameWindow.document?.documentElement;
      if (docElement !== null && docElement !== undefined) {
        const next: ResolvedTheme = docElement.classList.contains('dark') ? 'dark' : 'light';
        setTheme((current) => (current === next ? current : next));
      }
    } catch {
      /* cross-origin moment: the next poll/observer tick resyncs */
    }
  }, []);

  /** (Re)attaches the theme observer to the iframe's current document. */
  const attachThemeObserver = useCallback(() => {
    themeObserverRef.current?.disconnect();
    themeObserverRef.current = null;
    let docElement: HTMLElement | null | undefined;
    try {
      docElement = iframeRef.current?.contentWindow?.document?.documentElement;
    } catch {
      return;
    }
    if (docElement === null || docElement === undefined) return;
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => syncFromIframe());
    observer.observe(docElement, { attributes: true, attributeFilter: ['class'] });
    themeObserverRef.current = observer;
  }, [syncFromIframe]);

  // Route/theme sync: poll (covers SPA pushState) + document observer.
  useEffect(() => {
    syncFromIframe();
    attachThemeObserver();
    const id = window.setInterval(syncFromIframe, ROUTE_SYNC_POLL_MS);
    return () => {
      window.clearInterval(id);
      themeObserverRef.current?.disconnect();
      themeObserverRef.current = null;
    };
  }, [attachThemeObserver, syncFromIframe]);

  // Liveness: poll health, refresh on reconnect/focus, reload on recovery.
  useEffect(() => {
    let cancelled = false;
    let wasHealthy: boolean | null = null;
    const poll = async (): Promise<void> => {
      let ok: boolean;
      try {
        const response = await fetch(HEALTH_URL, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        ok = response.ok;
        await response.body?.cancel().catch(() => undefined);
      } catch {
        ok = false;
      }
      if (cancelled) return;
      setHealthy(ok);
      if (wasHealthy === false && ok) reloadIframe();
      wasHealthy = ok;
    };
    void poll();
    const id = window.setInterval(() => void poll(), HEALTH_POLL_MS);
    const onWake = (): void => void poll();
    window.addEventListener('online', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('online', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [reloadIframe]);

  // Fake status-bar clock: local HH:MM, refreshed every 15 s.
  useEffect(() => {
    const tick = (): void => setClockLabel(formatClockTime(new Date()));
    tick();
    const id = window.setInterval(tick, CLOCK_TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  // Fit scaling: measure the stage on resize (observer + window listener).
  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return undefined;
    const measure = (): void => {
      const rect = stage.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(stage);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const navigateIframeHome = useCallback((): void => {
    const frame = iframeRef.current;
    try {
      if (frame?.contentWindow) {
        frame.contentWindow.location.href = '/';
        return;
      }
    } catch {
      /* fall through to resetting src below */
    }
    if (frame !== null) frame.src = iframeSrcFor('/');
  }, []);

  const toggleTheme = useCallback((): void => {
    const next: ResolvedTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* the in-memory choice and the message below still apply */
    }
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:set-theme', mode: next },
        window.location.origin,
      );
    } catch {
      /* iframe mid-navigation: bm.theme applies when it loads */
    }
  }, [theme]);

  const openRawView = useCallback((): void => {
    const url = new URL(routePath, window.location.origin);
    try {
      const href = iframeRef.current?.contentWindow?.location.href;
      if (href !== undefined && href !== '') {
        const iframeUrl = new URL(href);
        if (iframeUrl.origin === window.location.origin) {
          url.pathname = iframeUrl.pathname;
          url.search = iframeUrl.search;
          url.hash = iframeUrl.hash;
        }
      }
    } catch {
      /* keep the pill route when the frame is mid-navigation */
    }
    url.searchParams.delete('dev_phone');
    url.searchParams.set('raw', '1');
    window.location.href = url.toString();
  }, [routePath]);

  /**
   * One-click sign-in as the dev account. Reuses the session when onboarding
   * is already done; otherwise runs OTP (code `123456`, needs
   * `OTP_FIXED_CODE`) and completes onboarding with dev defaults, mirroring
   * the onboarding mutation order. The session cookie is same-origin, so
   * the iframe shares it; navigating it home shows the signed-in app.
   */
  const devSignIn = useCallback(async (): Promise<void> => {
    setSignInState('busy');
    setSignInMessage('Signing in…');
    try {
      const existing = await trpcGet<SessionSummary | null>('auth.session').catch(() => null);
      if (existing?.onboardingDone !== true) {
        try {
          await trpcPost('auth.requestOtp', { phone: DEV_PHONE });
        } catch {
          /* a live fixed-code challenge may already exist; verify decides */
        }
        await trpcPost('auth.verifyOtp', { phone: DEV_PHONE, code: DEV_OTP });
        const session = await trpcGet<SessionSummary | null>('auth.session');
        if (session !== null && !session.onboardingDone) {
          await trpcPost('me.setCreature', {
            displayName: DEV_DISPLAY_NAME,
            species: 'pig',
            colour: 'orig',
          });
          try {
            await trpcPost('me.update', { handle: DEV_HANDLE });
          } catch {
            /* handle already owned by this account, or taken: non-fatal */
          }
          await trpcPost('me.setTaste', { tags: [], budgetBand: 'any' });
          await trpcPost('me.setVisibility', { mode: 'anon' });
          await trpcPost('me.completeOnboarding', null);
        }
      }
      setSignInState('done');
      setSignInMessage('Signed in');
      navigateIframeHome();
    } catch (error) {
      const code = error instanceof Error ? error.message : 'unknown error';
      setSignInState('error');
      setSignInMessage(`Sign-in failed (${code}) — is OTP_FIXED_CODE=123456 set?`);
    }
  }, [navigateIframeHome]);

  const onIframeLoad = useCallback((): void => {
    attachThemeObserver();
    syncFromIframe();
  }, [attachThemeObserver, syncFromIframe]);

  return (
    <div className="bm-devphone-studio" data-theme={theme}>
      <div className="bm-devphone-toolbar">
        <div className="bm-devphone-pill" role="toolbar" aria-label="Dev phone preview controls">
          <span
            className={`bm-devphone-live${healthy ? ' is-live' : ' is-down'}`}
            role="status"
            aria-live="polite"
          >
            <span className="bm-devphone-dot" aria-hidden="true" />
            {healthy ? 'Live' : 'Reconnecting…'}
          </span>
          <span className="bm-devphone-route" title={routePath}>
            {routePath}
          </span>
          <button type="button" className="bm-devphone-btn" onClick={toggleTheme}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button
            type="button"
            className="bm-devphone-btn"
            aria-pressed={!fitMode}
            onClick={() => setFitMode((current) => !current)}
          >
            {fitMode ? '100%' : 'Fit'}
          </button>
          <button type="button" className="bm-devphone-btn" onClick={reloadIframe}>
            Reload
          </button>
          <button
            type="button"
            className="bm-devphone-btn is-accent"
            disabled={signInState === 'busy'}
            onClick={() => void devSignIn()}
          >
            {signInState === 'busy' ? 'Signing in…' : 'Dev Sign-In'}
          </button>
          <button type="button" className="bm-devphone-btn" onClick={openRawView}>
            Raw view
          </button>
          {signInMessage !== null ? (
            <span
              className={`bm-devphone-feedback is-${signInState}`}
              role="status"
              aria-live="polite"
            >
              {signInMessage}
            </span>
          ) : null}
        </div>
      </div>
      <main className="bm-devphone-stage" ref={stageRef}>
        <div
          className="bm-devphone-scalebox"
          style={{ width: PHONE_WIDTH * scale, height: PHONE_HEIGHT * scale }}
        >
          <div className="bm-devphone-phone" style={{ transform: `scale(${scale})` }}>
            <span className="bm-devphone-hw bm-devphone-hw-action" aria-hidden="true" />
            <span className="bm-devphone-hw bm-devphone-hw-vol-up" aria-hidden="true" />
            <span className="bm-devphone-hw bm-devphone-hw-vol-down" aria-hidden="true" />
            <span className="bm-devphone-hw bm-devphone-hw-power" aria-hidden="true" />
            <span className="bm-devphone-hw bm-devphone-hw-camera" aria-hidden="true" />
            <div className="bm-devphone-frame">
              <div className="bm-devphone-bezel">
                <div className="bm-devphone-screen">
                  <iframe
                    ref={iframeRef}
                    className="bm-devphone-iframe"
                    src={iframeSrc}
                    title="BiteMap — iPhone 17 Pro preview"
                    width={SCREEN_WIDTH}
                    height={SCREEN_HEIGHT}
                    onLoad={onIframeLoad}
                  />
                  <div className="bm-devphone-island" aria-hidden="true">
                    <span className="bm-devphone-lens" />
                  </div>
                  <div className="bm-devphone-statusbar" aria-hidden="true">
                    <span className="bm-devphone-clock">{clockLabel}</span>
                    <span className="bm-devphone-status-icons">
                      <CellularIcon />
                      <WifiIcon />
                      <BatteryIcon />
                    </span>
                  </div>
                  <div className="bm-devphone-home-indicator" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
