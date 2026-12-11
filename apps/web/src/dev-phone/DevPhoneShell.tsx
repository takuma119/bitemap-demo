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
import { IframeReviewOverlay } from './IframeReviewOverlay';
import { ReviewDrawer } from './ReviewDrawer';
import { DEFAULT_GIT_INFO, IDLE_REVIEW_STATE, emptyReviewDraft } from './reviewTypes';
import type {
  DeleteMark,
  GitInfo,
  LayoutEdit,
  ReviewBackendState,
  ReviewDraft,
  ReviewMode,
  ReviewPin,
  ReviewSelection,
  ReviewState,
  RoundRecord,
} from './reviewTypes';

type ResolvedTheme = 'light' | 'dark';
type DrawerTab = 'review' | 'history';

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
/** Visual-review backend (Vite dev plugin) endpoints. */
const REVIEW_EVENTS_URL = '/__dev-review/events';
const REVIEW_STATE_URL = '/__dev-review/state';
const REVIEW_DRAFT_URL = '/__dev-review/draft';
const REVIEW_UNLOCK_URL = '/__dev-review/unlock';
const REVIEW_AUTOSAVE_DEBOUNCE_MS = 600;
const FILE_ACTIVITY_WINDOW_MS = 3_000;
const MAX_HISTORY_DEPTH = 100;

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

  // Visual review loop state (all optional: defaults render an idle shell
  // when the /__dev-review backend is absent, e.g. isolated preview).
  const [reviewState, setReviewState] = useState<ReviewState>(IDLE_REVIEW_STATE);
  const [rounds, setRounds] = useState<RoundRecord[]>([]);
  const [gitInfo, setGitInfo] = useState<GitInfo>(DEFAULT_GIT_INFO);
  const [draft, setDraft] = useState<ReviewDraft>(() => emptyReviewDraft(0));
  const [reviewActive, setReviewActive] = useState(false);
  const [reviewMode, setReviewMode] = useState<ReviewMode>('edit');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('review');
  const [selected, setSelected] = useState<ReviewSelection>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [fileActive, setFileActive] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState<string | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);
  const draftRef = useRef<ReviewDraft>(draft);
  const pastRef = useRef<ReviewDraft[]>([]);
  const futureRef = useRef<ReviewDraft[]>([]);
  const lastSavedRef = useRef<string>(JSON.stringify(draft));
  const fileTimerRef = useRef<number | null>(null);
  const [prevAgentLocked, setPrevAgentLocked] = useState(false);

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

  /** Applies a backend state payload; adopts its draft when safe to do so. */
  const applyBackendState = useCallback((payload: ReviewBackendState): void => {
    if (payload.state !== null && typeof payload.state === 'object') {
      setReviewState(payload.state);
    }
    if (Array.isArray(payload.rounds)) setRounds(payload.rounds);
    if (payload.git !== null && typeof payload.git === 'object') setGitInfo(payload.git);
    if (payload.draft === null || typeof payload.draft !== 'object') return;
    const local = draftRef.current;
    const localJson = JSON.stringify(local);
    const serverJson = JSON.stringify(payload.draft);
    const roundChanged = payload.draft.round !== local.round;
    if (!roundChanged && localJson !== lastSavedRef.current) return;
    if (localJson === serverJson) return;
    draftRef.current = payload.draft;
    lastSavedRef.current = serverJson;
    setDraft(payload.draft);
    if (roundChanged) {
      pastRef.current = [];
      futureRef.current = [];
      setCanUndo(false);
      setCanRedo(false);
    }
  }, []);

  // Visual-review backend: initial state fetch + SSE subscription.
  useEffect(() => {
    let cancelled = false;
    fetch(REVIEW_STATE_URL, { credentials: 'same-origin', cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        if (!cancelled && data !== null) applyBackendState(data as ReviewBackendState);
      })
      .catch(() => undefined);

    let source: EventSource | null = null;
    try {
      source = new EventSource(REVIEW_EVENTS_URL);
    } catch {
      source = null;
    }
    if (source !== null) {
      source.onmessage = (event: MessageEvent<string>) => {
        let parsed: {
          type?: string;
          state?: ReviewState;
          rounds?: RoundRecord[];
          draft?: ReviewDraft;
          git?: GitInfo;
        };
        try {
          parsed = JSON.parse(event.data) as typeof parsed;
        } catch {
          return;
        }
        if (parsed.type === 'state' && parsed.state !== undefined) {
          applyBackendState({
            state: parsed.state,
            rounds: parsed.rounds ?? [],
            draft: parsed.draft ?? draftRef.current,
            git: parsed.git ?? DEFAULT_GIT_INFO,
          });
        } else if (parsed.type === 'file-activity') {
          setFileActive(true);
          if (fileTimerRef.current !== null) window.clearTimeout(fileTimerRef.current);
          fileTimerRef.current = window.setTimeout(
            () => setFileActive(false),
            FILE_ACTIVITY_WINDOW_MS,
          );
        }
      };
    }
    return () => {
      cancelled = true;
      source?.close();
      if (fileTimerRef.current !== null) window.clearTimeout(fileTimerRef.current);
    };
  }, [applyBackendState]);

  // Debounced draft autosave (skips until the draft actually diverges).
  useEffect(() => {
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedRef.current) return undefined;
    const timer = window.setTimeout(() => {
      lastSavedRef.current = serialized;
      fetch(REVIEW_DRAFT_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: serialized,
      }).catch(() => {
        lastSavedRef.current = '';
      });
    }, REVIEW_AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);

  // Agent lock: while working, review exits cleanly (draft preserved).
  // Render-phase adjustment (React's documented prop→state sync pattern).
  const agentLocked = reviewState.locked || reviewState.status === 'working';
  if (agentLocked !== prevAgentLocked) {
    setPrevAgentLocked(agentLocked);
    if (agentLocked && reviewActive) setReviewActive(false);
  }

  /** Commits a structural draft change with one undo step. */
  const commitDraft = useCallback((updater: (draft: ReviewDraft) => ReviewDraft): void => {
    const prev = draftRef.current;
    const next = updater(prev);
    if (next === prev) return;
    pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY_DEPTH - 1)), prev];
    futureRef.current = [];
    setCanUndo(true);
    setCanRedo(false);
    const stamped: ReviewDraft = { ...next, updatedAt: new Date().toISOString() };
    draftRef.current = stamped;
    setDraft(stamped);
  }, []);

  const undoReview = useCallback((): void => {
    const past = pastRef.current;
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    if (prev === undefined) return;
    pastRef.current = past.slice(0, -1);
    futureRef.current = [...futureRef.current, draftRef.current];
    setCanUndo(pastRef.current.length > 0);
    setCanRedo(true);
    draftRef.current = prev;
    setDraft(prev);
  }, []);

  const redoReview = useCallback((): void => {
    const future = futureRef.current;
    if (future.length === 0) return;
    const next = future[future.length - 1];
    if (next === undefined) return;
    futureRef.current = future.slice(0, -1);
    pastRef.current = [...pastRef.current, draftRef.current];
    setCanRedo(futureRef.current.length > 0);
    setCanUndo(true);
    draftRef.current = next;
    setDraft(next);
  }, []);

  const addEdit = useCallback(
    (edit: LayoutEdit): void => commitDraft((d) => ({ ...d, edits: [...d.edits, edit] })),
    [commitDraft],
  );
  const updateEdit = useCallback(
    (edit: LayoutEdit): void =>
      commitDraft((d) => ({
        ...d,
        edits: d.edits.map((e) => (e.id === edit.id ? edit : e)),
      })),
    [commitDraft],
  );
  const removeEdit = useCallback(
    (id: string): void => commitDraft((d) => ({ ...d, edits: d.edits.filter((e) => e.id !== id) })),
    [commitDraft],
  );
  const addDelete = useCallback(
    (del: DeleteMark): void => commitDraft((d) => ({ ...d, deletes: [...d.deletes, del] })),
    [commitDraft],
  );
  const removeDelete = useCallback(
    (id: string): void =>
      commitDraft((d) => ({ ...d, deletes: d.deletes.filter((x) => x.id !== id) })),
    [commitDraft],
  );
  const addPin = useCallback(
    (pin: ReviewPin): void => commitDraft((d) => ({ ...d, pins: [...d.pins, pin] })),
    [commitDraft],
  );
  const updatePin = useCallback(
    (pin: ReviewPin): void =>
      commitDraft((d) => ({
        ...d,
        pins: d.pins.map((p) => (p.id === pin.id ? pin : p)),
      })),
    [commitDraft],
  );
  const removePin = useCallback(
    (id: string): void => commitDraft((d) => ({ ...d, pins: d.pins.filter((p) => p.id !== id) })),
    [commitDraft],
  );
  const resetAllReview = useCallback((): void => {
    commitDraft((d) =>
      d.edits.length === 0 && d.deletes.length === 0 && d.pins.length === 0
        ? d
        : { ...d, edits: [], deletes: [], pins: [] },
    );
    setSelected(null);
  }, [commitDraft]);

  /** Round-note edits autosave but do not flood the undo stack. */
  const changeGeneralNote = useCallback((note: string): void => {
    const prev = draftRef.current;
    if (prev.generalNote === note) return;
    const next: ReviewDraft = {
      ...prev,
      generalNote: note,
      updatedAt: new Date().toISOString(),
    };
    draftRef.current = next;
    setDraft(next);
  }, []);

  /** Shared selection setter that ignores no-op reselections (loop guard). */
  const handleSelect = useCallback((selection: ReviewSelection): void => {
    setSelected((prev) =>
      prev?.kind === selection?.kind && prev?.id === selection?.id ? prev : selection,
    );
  }, []);

  /** Navigates the iframe (SPA pushState when possible, else reload). */
  const navigateIframeTo = useCallback((route: string): void => {
    const frame = iframeRef.current;
    const target = iframeSrcFor(route);
    try {
      const frameWindow = frame?.contentWindow;
      if (frameWindow !== null && frameWindow !== undefined) {
        frameWindow.history.pushState(null, '', target);
        const popStateCtor = (frameWindow as unknown as { PopStateEvent?: typeof PopStateEvent })
          .PopStateEvent;
        const popstate =
          popStateCtor !== undefined ? new popStateCtor('popstate') : new PopStateEvent('popstate');
        frameWindow.dispatchEvent(popstate);
        return;
      }
    } catch {
      /* mid-navigation: fall through to a full load */
    }
    try {
      if (frame?.contentWindow) frame.contentWindow.location.href = target;
      else if (frame !== null) frame.src = target;
    } catch {
      if (frame !== null) frame.src = target;
    }
  }, []);

  const unlockReview = useCallback((): void => {
    fetch(REVIEW_UNLOCK_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        const state = (data as { state?: ReviewState } | null)?.state;
        if (state !== undefined) setReviewState(state);
      })
      .catch(() => undefined);
  }, []);

  const copyAgentPrompt = useCallback((): void => {
    if (agentPrompt === null) return;
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) return;
    clipboard
      .writeText(agentPrompt)
      .then(() => setPromptCopied(true))
      .catch(() => setPromptCopied(false));
  }, [agentPrompt]);

  const toggleReviewActive = useCallback((): void => {
    setReviewActive((current) => {
      if (!current) {
        setDrawerTab('review');
        setDrawerOpen(true);
      }
      return !current;
    });
  }, []);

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
          {reviewState.status === 'working' ? (
            <>
              <span
                className="bm-devphone-agent is-working"
                role="status"
                title={reviewState.summary !== '' ? reviewState.summary : 'Agent working'}
              >
                <span className="bm-devphone-dot" aria-hidden="true" />
                Agent working…
              </span>
              <button type="button" className="bm-devphone-btn" onClick={unlockReview}>
                Unlock
              </button>
            </>
          ) : reviewState.status === 'ready' ? (
            <span className="bm-devphone-agent is-ready" role="status">
              Ready · Round {reviewState.round}
            </span>
          ) : reviewState.status === 'changes_requested' ? (
            <span className="bm-devphone-agent is-changes" role="status">
              Changes requested · Round {reviewState.round}
            </span>
          ) : reviewState.status === 'approved' ? (
            <span className="bm-devphone-agent is-ready" role="status">
              Approved · Round {reviewState.round}
            </span>
          ) : (
            <span className="bm-devphone-agent is-idle" role="status">
              Idle
            </span>
          )}
          {fileActive ? (
            <span className="bm-devphone-updating" role="status">
              <span className="bm-devphone-dot" aria-hidden="true" />
              Updating…
            </span>
          ) : null}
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
          <button
            type="button"
            className={`bm-devphone-btn bm-devphone-review-btn${reviewActive ? ' is-active' : ''}${reviewState.status === 'ready' && !reviewActive ? ' is-ready' : ''}`}
            aria-pressed={reviewActive}
            disabled={reviewState.locked}
            title={
              reviewState.locked ? 'Locked while AI agent is editing UI' : 'Review & edit the UI'
            }
            onClick={toggleReviewActive}
          >
            Review &amp; Edit
          </button>
          <button
            type="button"
            className="bm-devphone-btn"
            aria-pressed={drawerOpen && drawerTab === 'history'}
            onClick={() => {
              if (drawerOpen && drawerTab === 'history') {
                setDrawerOpen(false);
              } else {
                setDrawerTab('history');
                setDrawerOpen(true);
              }
            }}
          >
            History
            {rounds.length > 0 ? <span className="bm-devphone-count">{rounds.length}</span> : null}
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
      {reviewActive ? (
        <div className="bm-devphone-toolbar bm-devphone-subbar-row">
          <div
            className="bm-devphone-pill bm-devphone-subbar"
            role="toolbar"
            aria-label="Review tools"
          >
            <button
              type="button"
              className="bm-devphone-btn"
              aria-pressed={reviewMode === 'use'}
              onClick={() => setReviewMode('use')}
            >
              Use <span className="bm-devphone-kbd">(U)</span>
            </button>
            <button
              type="button"
              className="bm-devphone-btn"
              aria-pressed={reviewMode === 'edit'}
              onClick={() => setReviewMode('edit')}
            >
              Edit <span className="bm-devphone-kbd">(E)</span>
            </button>
            <button
              type="button"
              className="bm-devphone-btn"
              aria-pressed={reviewMode === 'pin'}
              onClick={() => setReviewMode('pin')}
            >
              Pin <span className="bm-devphone-kbd">(P)</span>
            </button>
            <button
              type="button"
              className="bm-devphone-btn"
              disabled={!canUndo}
              onClick={undoReview}
            >
              Undo
            </button>
            <button
              type="button"
              className="bm-devphone-btn"
              disabled={!canRedo}
              onClick={redoReview}
            >
              Redo
            </button>
            <button type="button" className="bm-devphone-btn" onClick={resetAllReview}>
              Reset All
            </button>
            {agentPrompt !== null ? (
              <button type="button" className="bm-devphone-btn is-accent" onClick={copyAgentPrompt}>
                {promptCopied ? 'Copied ✓' : 'Copy Prompt'}
              </button>
            ) : null}
            <button
              type="button"
              className="bm-devphone-btn"
              aria-pressed={drawerOpen && drawerTab === 'review'}
              onClick={() => {
                if (drawerOpen && drawerTab === 'review') {
                  setDrawerOpen(false);
                } else {
                  setDrawerTab('review');
                  setDrawerOpen(true);
                }
              }}
            >
              Review Panel
            </button>
          </div>
        </div>
      ) : null}
      <div className="bm-devphone-workspace">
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
                    <IframeReviewOverlay
                      iframeRef={iframeRef}
                      scale={scale}
                      reviewActive={reviewActive}
                      mode={reviewMode}
                      onModeChange={setReviewMode}
                      routePath={routePath}
                      theme={theme}
                      edits={draft.edits}
                      deletes={draft.deletes}
                      pins={draft.pins}
                      selected={selected}
                      onSelect={handleSelect}
                      onAddEdit={addEdit}
                      onUpdateEdit={updateEdit}
                      onRemoveEdit={removeEdit}
                      onAddDelete={addDelete}
                      onRemoveDelete={removeDelete}
                      onAddPin={addPin}
                      onUpdatePin={updatePin}
                      onRemovePin={removePin}
                      onUndo={undoReview}
                      onRedo={redoReview}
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
        {drawerOpen ? (
          <ReviewDrawer
            tab={drawerTab}
            onTabChange={setDrawerTab}
            onClose={() => setDrawerOpen(false)}
            draft={draft}
            rounds={rounds}
            git={gitInfo}
            theme={theme}
            currentRoute={routePath}
            selected={selected}
            onSelect={handleSelect}
            onNavigate={navigateIframeTo}
            onGeneralNoteChange={changeGeneralNote}
            onUpdatePin={updatePin}
            onRemovePin={removePin}
            onRemoveEdit={removeEdit}
            onRemoveDelete={removeDelete}
            onAfterRevert={reloadIframe}
            onAgentPrompt={(prompt) => {
              setAgentPrompt(prompt);
              setPromptCopied(false);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
