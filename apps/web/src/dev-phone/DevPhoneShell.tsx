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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

import './DevPhoneShell.css';
import { DesignConceptsModal } from './DesignConceptsModal';
import { IframeReviewOverlay } from './IframeReviewOverlay';
import { ReviewDrawer } from './ReviewDrawer';
import { REVIEW_LANG_OPTIONS, getReviewStrings, useReviewLang } from './reviewI18n';
import type { ReviewStrings } from './reviewI18n';
import {
  DEFAULT_GIT_INFO,
  IDLE_CONCEPTS_STATE,
  IDLE_REVIEW_STATE,
  emptyReviewDraft,
} from './reviewTypes';
import type {
  AddedShape,
  BasicShapeKind,
  BuildingPreviewInfo,
  CapturingInfo,
  DeleteMark,
  DesignConceptsState,
  DrawerTab,
  GitInfo,
  LayoutEdit,
  ReviewBackendState,
  ReviewDraft,
  ReviewListenerInfo,
  ReviewMode,
  ReviewPin,
  ReviewSelection,
  ReviewState,
  RoundRecord,
} from './reviewTypes';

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
/** Visual-review backend (Vite dev plugin) endpoints. */
const REVIEW_EVENTS_URL = '/__dev-review/events';
const REVIEW_STATE_URL = '/__dev-review/state';
const REVIEW_DRAFT_URL = '/__dev-review/draft';
const REVIEW_UNLOCK_URL = '/__dev-review/unlock';
const REVIEW_VIEWPORT_URL = '/__dev-review/viewport';
const REVIEW_PREVIEW_BUILD_URL = '/__dev-review/preview-build';
const SHAPE_KINDS: BasicShapeKind[] = ['box', 'pill', 'circle', 'text'];
const REVIEW_AUTOSAVE_DEBOUNCE_MS = 600;
const FILE_ACTIVITY_WINDOW_MS = 3_000;
const MAX_HISTORY_DEPTH = 100;

/** Id + CSS of the dev-only live-motion sheet injected into the app iframe. */
const LIVE_MOTION_STYLE_ID = 'bm-devphone-live-motion';
const LIVE_MOTION_CSS = `
@media (prefers-reduced-motion: no-preference) {
  * {
    transition:
      transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 220ms ease,
      margin 240ms cubic-bezier(0.22, 1, 0.36, 1),
      padding 240ms cubic-bezier(0.22, 1, 0.36, 1),
      background-color 220ms ease,
      border-color 220ms ease !important;
  }
}
`;

interface SessionSummary {
  userId: string;
  role: string;
  onboardingDone: boolean;
}

/** Strip `?query`/`#hash` and a trailing slash so routes compare cleanly. */
function normalizeRoutePath(p: string): string {
  const noHash = p.split('#')[0] ?? '';
  const noQuery = noHash.split('?')[0] ?? '';
  if (noQuery.length > 1 && noQuery.endsWith('/')) return noQuery.replace(/\/+$/, '');
  return noQuery === '' ? '/' : noQuery;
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

/** Asset URL for a stored round screenshot (`before`/`annotated` paths). */
function assetUrl(path: string): string {
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/__dev-review/asset?path=${encoded}`;
}

/** Version heading: `v0 · Baseline` for the baseline, else `v<n>`. */
function versionLabel(round: RoundRecord, strings: ReviewStrings): string {
  return round.round === 0 || round.status === 'baseline'
    ? strings.baselineVersion
    : `v${round.round}`;
}

/** Localised badge text for a round/review status (the raw value stays in `data-status`). */
function statusLabel(status: string, strings: ReviewStrings): string {
  switch (status) {
    case 'baseline':
      return strings.statusBaseline;
    case 'ready':
      return strings.statusReady;
    case 'changes_requested':
      return strings.statusChangesRequested;
    case 'approved':
      return strings.statusApproved;
    case 'reverted':
      return strings.statusReverted;
    default:
      return status;
  }
}

/** Localised label for a basic add-shape kind. */
function shapeLabel(kind: BasicShapeKind, strings: ReviewStrings): string {
  switch (kind) {
    case 'box':
      return strings.shapeBox;
    case 'pill':
      return strings.shapePill;
    case 'circle':
      return strings.shapeCircle;
    case 'text':
      return strings.shapeText;
  }
}

/** Short local time for a version row, falling back to the raw string. */
function formatShortTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** True when a version has a captured screenshot for this exact route. */
function hasRouteShot(round: RoundRecord, route: string): boolean {
  return (round.screenshots ?? []).some(
    (s) => s.route === route && Boolean(s.beforePath ?? s.annotatedPath),
  );
}

/**
 * Shared UI surfaces whose changes can affect any page (the app shell,
 * shared components/styles, and the HTML entry).
 */
const SHARED_UI_PREFIXES = [
  'apps/web/src/ui/',
  'apps/web/src/styles/',
  'apps/web/src/app/',
  'apps/web/src/App.tsx',
  'apps/web/index.html',
];

/** Source prefixes that implement one route (see `roundTouchesRoute`). */
function routePrefixes(route: string): string[] {
  if (route === '/') return ['apps/web/src/screens/map/', 'apps/web/src/map/'];
  if (route === '/rank' || route.startsWith('/rank/')) return ['apps/web/src/screens/rank/'];
  if (route === '/meals' || route.startsWith('/meals/')) return ['apps/web/src/screens/meals/'];
  if (route === '/bites' || route.startsWith('/bites/')) {
    return ['apps/web/src/screens/bites/', 'apps/web/src/screens/social/'];
  }
  if (route === '/me' || route.startsWith('/me/')) {
    return ['apps/web/src/screens/me/', 'apps/web/src/screens/profile/'];
  }
  if (route.startsWith('/place/')) {
    return ['apps/web/src/screens/place/', 'apps/web/src/screens/map/'];
  }
  if (route === '/onboarding' || route.startsWith('/onboarding/')) {
    return ['apps/web/src/screens/onboarding/'];
  }
  return [];
}

/**
 * True when a round's git changes touched `route`: any changed file under
 * the route's own sources or the shared UI prefixes. The baseline always
 * touches every route; a round without file data (a manual snapshot)
 * falls back to whether it has a screenshot of the route.
 */
function roundTouchesRoute(round: RoundRecord, route: string): boolean {
  if (round.round === 0 || round.status === 'baseline') return true;
  const prefixes = [...routePrefixes(route), ...SHARED_UI_PREFIXES];
  if (round.filesChanged.length > 0) {
    return round.filesChanged.some((file) => prefixes.some((prefix) => file.startsWith(prefix)));
  }
  return hasRouteShot(round, route);
}

/**
 * Best screenshot for the left (previous) phone: exact route+theme, then
 * route only (with a theme badge). Never falls back to another route.
 */
function pickLeftShot(
  round: RoundRecord,
  route: string,
  theme: ResolvedTheme,
): { path: string | null; badge: string | null } {
  const shots = round.screenshots ?? [];
  const pathOf = (shot: RoundRecord['screenshots'][number]): string | null =>
    shot.beforePath ?? shot.annotatedPath ?? null;
  const exact = shots.find((s) => s.route === route && s.theme === theme && pathOf(s) !== null);
  if (exact !== undefined) return { path: pathOf(exact), badge: null };
  const byRoute = shots.find((s) => s.route === route && pathOf(s) !== null);
  if (byRoute !== undefined) {
    return { path: pathOf(byRoute), badge: `${byRoute.theme ?? '?'} theme` };
  }
  return { path: null, badge: null };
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
  const leftIframeRef = useRef<HTMLIFrameElement | null>(null);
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
  const [addShapeKind, setAddShapeKind] = useState<BasicShapeKind>('box');
  /** `null` = auto (compare on once versions exist); the toggle overrides. */
  const [comparePref, setComparePref] = useState<boolean | null>(null);
  /** Manually chosen left-phone version per route; each page keeps its own. */
  const [manualLeftByRoute, setManualLeftByRoute] = useState<Record<string, number>>({});
  const [versionScope, setVersionScope] = useState<'page' | 'all'>('page');
  const [capturing, setCapturing] = useState<CapturingInfo | null>(null);
  const [buildingPreview, setBuildingPreview] = useState<BuildingPreviewInfo | null>(null);
  /** Whether the left phone follows the live phone's route (compare mode). */
  const [routeSynced, setRouteSynced] = useState(true);
  /** Rounds already asked to lazily build an interactive preview. */
  const requestedBuildRef = useRef<Set<number>>(new Set());
  /** Last `ready` round seen, so a new ready round clears manual left picks. */
  const prevReadyRoundRef = useRef<number>(0);
  /** Reactive mirror of `requestedBuildRef` for the building UI state. */
  const [requestedBuildRounds, setRequestedBuildRounds] = useState<ReadonlySet<number>>(
    () => new Set<number>(),
  );
  const [versionsCollapsed, setVersionsCollapsed] = useState(false);
  const [lang, setLang] = useReviewLang();
  const t = getReviewStrings(lang);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('review');
  const [selected, setSelected] = useState<ReviewSelection>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [fileActive, setFileActive] = useState(false);
  const [listener, setListener] = useState<ReviewListenerInfo | null>(null);
  const [concepts, setConcepts] = useState<DesignConceptsState>(IDLE_CONCEPTS_STATE);
  const [conceptsOpen, setConceptsOpen] = useState(false);
  /** Previous concepts status, so the requested→ready edge auto-opens. */
  const prevConceptsStatusRef = useRef<DesignConceptsState['status']>(IDLE_CONCEPTS_STATE.status);

  /**
   * Applies a concepts payload while keeping the reviewer's generator choice:
   * the dev-review backend does not persist `engine`, so SSE state payloads
   * would otherwise reset it on every update.
   */
  const handleConceptsChange = useCallback((next: DesignConceptsState): void => {
    setConcepts((current) => ({
      ...next,
      engine: next.engine ?? current.engine ?? 'both',
    }));
  }, []);
  const draftRef = useRef<ReviewDraft>(draft);
  const pastRef = useRef<ReviewDraft[]>([]);
  const futureRef = useRef<ReviewDraft[]>([]);
  const lastSavedRef = useRef<string>(JSON.stringify(draft));
  /** Bumped on every local draft mutation; a save only counts while current. */
  const localDraftSeqRef = useRef(0);
  /** True while local edits exist that no successful autosave confirmed. */
  const hasUnsavedLocalRef = useRef(false);
  /** Autosave POSTs currently in flight. */
  const draftSaveInFlightRef = useRef(0);
  const fileTimerRef = useRef<number | null>(null);

  /** Rounds for this session/branch, oldest first (`v0` baseline included). */
  const sessionVersions = useMemo(() => {
    const filtered = gitInfo.branch
      ? rounds.filter((r) => !r.branch || r.branch === gitInfo.branch)
      : rounds;
    return [...filtered].sort((a, b) => a.round - b.round);
  }, [rounds, gitInfo.branch]);

  const manualForRoute = manualLeftByRoute[routePath] ?? null;
  const manualLeftExists =
    manualForRoute !== null && sessionVersions.some((r) => r.round === manualForRoute);
  const pageVersions = sessionVersions.filter(
    (r) =>
      roundTouchesRoute(r, routePath) ||
      hasRouteShot(r, routePath) ||
      (capturing !== null && capturing.round === r.round && capturing.route === routePath) ||
      (buildingPreview !== null && buildingPreview.round === r.round) ||
      (manualLeftExists && r.round === manualForRoute),
  );
  const visibleVersions = versionScope === 'page' ? pageVersions : sessionVersions;
  const compareActive = comparePref ?? (sessionVersions.length > 0 || capturing !== null);
  const defaultLeftRound =
    pageVersions.length >= 2
      ? (pageVersions[pageVersions.length - 2]?.round ?? null)
      : pageVersions.length === 1
        ? (pageVersions[0]?.round ?? null)
        : null;
  const leftRound =
    manualForRoute !== null && sessionVersions.some((r) => r.round === manualForRoute)
      ? manualForRoute
      : defaultLeftRound;
  const leftVersion =
    leftRound !== null ? (sessionVersions.find((r) => r.round === leftRound) ?? null) : null;
  const leftShot =
    leftVersion !== null
      ? pickLeftShot(leftVersion, routePath, theme)
      : { path: null, badge: null };
  const leftIsInteractive = leftVersion !== null && leftVersion.hasPreviewBuild === true;
  const leftIsBuilding =
    leftVersion !== null &&
    leftVersion.hasPreviewBuild !== true &&
    (buildingPreview?.round === leftVersion.round || requestedBuildRounds.has(leftVersion.round));
  /**
   * Initial interactive-preview src, frozen per round: later route/theme
   * changes reach the left phone by `postMessage` (no iframe reload).
   */
  const leftPreviewSrc = useMemo(
    (): string | null => {
      if (leftVersion === null || leftVersion.hasPreviewBuild !== true) return null;
      const sha = leftVersion.commitSha;
      if (typeof sha === 'string' && /^[a-f0-9]{7,40}$/i.test(sha)) {
        return `/__dev-review/preview/sha/${sha}${routePath}?dev_phone=1&theme=${theme}`;
      }
      return `/__dev-review/preview/v${leftVersion.round}${routePath}?dev_phone=1&theme=${theme}`;
    },
    // Memoized per round on purpose: route/theme sync via postMessage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leftVersion?.round, leftVersion?.commitSha, leftVersion?.hasPreviewBuild],
  );

  const scale =
    fitMode && stageSize.width > 0 && stageSize.height > 0
      ? compareActive
        ? Math.min(
            1,
            Math.max(
              0.2,
              Math.min(
                (stageSize.width - 120) / (PHONE_WIDTH * 2),
                (stageSize.height - 84) / PHONE_HEIGHT,
              ),
            ),
          )
        : Math.min((stageSize.width - 48) / PHONE_WIDTH, (stageSize.height - 48) / PHONE_HEIGHT)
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
    try {
      leftIframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:set-theme', mode: next },
        window.location.origin,
      );
    } catch {
      /* left preview mid-navigation: its onLoad syncs the theme */
    }
  }, [theme]);

  /**
   * One-click sign-in as the dev account. Reuses the session when onboarding
   * is already done; otherwise runs OTP (code `123456`, needs
   * `OTP_FIXED_CODE`) and completes onboarding with dev defaults, mirroring
   * the onboarding mutation order. The session cookie is same-origin, so
   * the iframe shares it; navigating it home shows the signed-in app.
   */
  const devSignIn = useCallback(async (): Promise<void> => {
    setSignInState('busy');
    setSignInMessage(null);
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
      setSignInMessage(null);
      navigateIframeHome();
    } catch (error) {
      const code = error instanceof Error ? error.message : 'unknown error';
      setSignInState('error');
      setSignInMessage(t.signInFailed(code));
    }
  }, [navigateIframeHome, t]);

  /** Applies a backend state payload; adopts its draft when safe to do so. */
  const applyBackendState = useCallback(
    (payload: ReviewBackendState): void => {
      if (payload.state !== null && typeof payload.state === 'object') {
        setReviewState(payload.state);
      }
      if (Array.isArray(payload.rounds)) setRounds(payload.rounds);
      if (payload.git !== null && typeof payload.git === 'object') setGitInfo(payload.git);
      setListener(payload.listener ?? null);
      setCapturing(payload.capturing ?? null);
      setBuildingPreview(payload.buildingPreview ?? null);
      if (payload.concepts !== undefined && payload.concepts !== null) {
        handleConceptsChange(payload.concepts);
      }
      if (payload.draft === null || typeof payload.draft !== 'object') return;
      // Older backends omit `additions` (and maybe `deletes`): normalise so
      // every consumer can treat the draft arrays as always present.
      const serverDraft: ReviewDraft = {
        ...payload.draft,
        edits: payload.draft.edits ?? [],
        deletes: payload.draft.deletes ?? [],
        pins: payload.draft.pins ?? [],
        additions: payload.draft.additions ?? [],
      };
      const local = draftRef.current;
      const localJson = JSON.stringify(local);
      const serverJson = JSON.stringify(serverDraft);
      const roundChanged = serverDraft.round !== local.round;
      // SSE echoes carry the on-disk draft, which lags local edits until the
      // autosave POST lands: never overwrite unsaved or in-flight local work.
      if (!roundChanged && (hasUnsavedLocalRef.current || draftSaveInFlightRef.current > 0)) return;
      if (!roundChanged && localJson !== lastSavedRef.current) return;
      if (localJson === serverJson) return;
      draftRef.current = serverDraft;
      lastSavedRef.current = serverJson;
      setDraft(serverDraft);
      if (roundChanged) {
        hasUnsavedLocalRef.current = false;
        pastRef.current = [];
        futureRef.current = [];
        setCanUndo(false);
        setCanRedo(false);
      }
    },
    [handleConceptsChange],
  );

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
          listener?: ReviewListenerInfo | null;
          capturing?: CapturingInfo | null;
          buildingPreview?: BuildingPreviewInfo | null;
          concepts?: DesignConceptsState;
          file?: string;
        };
        try {
          parsed = JSON.parse(event.data) as typeof parsed;
        } catch {
          return;
        }
        if (parsed.type === 'state' && parsed.state !== undefined) {
          // Leaving the working state drops the stale activity state.
          if (parsed.state.status !== 'working') setFileActive(false);
          applyBackendState({
            state: parsed.state,
            rounds: parsed.rounds ?? [],
            draft: parsed.draft ?? draftRef.current,
            git: parsed.git ?? DEFAULT_GIT_INFO,
            listener: parsed.listener ?? null,
            capturing: parsed.capturing ?? null,
            buildingPreview: parsed.buildingPreview ?? null,
            concepts: parsed.concepts,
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
  // `lastSavedRef` only advances once the POST succeeds and no newer local
  // edit landed meanwhile, so an SSE echo arriving mid-save cannot mistake
  // the stale on-disk draft for the saved one and overwrite local work.
  useEffect(() => {
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedRef.current) return undefined;
    const timer = window.setTimeout(() => {
      const seq = localDraftSeqRef.current;
      draftSaveInFlightRef.current += 1;
      fetch(REVIEW_DRAFT_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: serialized,
      })
        .then(async (res) => {
          if (!res.ok || localDraftSeqRef.current !== seq) return;
          const raw: unknown = await res.json().catch(() => null);
          const data =
            raw !== null && typeof raw === 'object' ? (raw as { draft?: ReviewDraft }) : null;
          lastSavedRef.current = JSON.stringify(data?.draft ?? draftRef.current);
          hasUnsavedLocalRef.current = false;
        })
        .catch(() => {
          lastSavedRef.current = '';
        })
        .finally(() => {
          draftSaveInFlightRef.current = Math.max(0, draftSaveInFlightRef.current - 1);
        });
    }, REVIEW_AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);

  // Viewport sync: debounced, so backend auto-snapshots capture the
  // route/theme currently on the right (live) phone.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetch(REVIEW_VIEWPORT_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ route: routePath, theme }),
      }).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [routePath, theme]);

  // Lazily build the interactive preview for a left version that has none
  // (evicted from the backend cache); requested once per round.
  useEffect(() => {
    if (leftVersion === null || leftVersion.hasPreviewBuild === true) return;
    if (requestedBuildRef.current.has(leftVersion.round)) return;
    requestedBuildRef.current.add(leftVersion.round);
    setRequestedBuildRounds((prev) => {
      if (prev.has(leftVersion.round)) return prev;
      const next = new Set(prev);
      next.add(leftVersion.round);
      return next;
    });
    fetch(REVIEW_PREVIEW_BUILD_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ round: leftVersion.round }),
    }).catch(() => undefined);
  }, [leftVersion]);

  // Route sync (compare stage): mirror the live phone's route into the
  // interactive left phone without reloading it.
  useEffect(() => {
    if (!routeSynced || !leftIsInteractive) return;
    try {
      leftIframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:navigate', route: routePath },
        window.location.origin,
      );
    } catch {
      /* left preview mid-navigation: its onLoad resyncs the route */
    }
  }, [routePath, routeSynced, leftIsInteractive]);

  // Theme sync: every resolved theme change reaches both phones.
  useEffect(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:set-theme', mode: theme },
        window.location.origin,
      );
    } catch {
      /* iframe mid-navigation: bm.theme applies when it loads */
    }
    try {
      leftIframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:set-theme', mode: theme },
        window.location.origin,
      );
    } catch {
      /* left preview mid-navigation: its onLoad resyncs the theme */
    }
  }, [theme]);

  // New ready round: drop manual left picks so the left phone, Versions
  // highlight, and left caption advance to the just-previous version.
  useEffect(() => {
    if (reviewState.status !== 'ready') return;
    if (reviewState.round > prevReadyRoundRef.current) {
      setManualLeftByRoute({});
      setSelected(null);
      const clean = emptyReviewDraft(reviewState.round);
      draftRef.current = clean;
      lastSavedRef.current = JSON.stringify(clean);
      hasUnsavedLocalRef.current = false;
      pastRef.current = [];
      futureRef.current = [];
      setCanUndo(false);
      setCanRedo(false);
      setDraft(clean);
    }
    prevReadyRoundRef.current = reviewState.round;
  }, [reviewState.status, reviewState.round]);

  // Mockups finished: surface the generated images in the right drawer right
  // away (closing the drawer never cancels a generation).
  useEffect(() => {
    const prev = prevConceptsStatusRef.current;
    if ((prev === 'requested' || prev === 'regenerating') && concepts.status === 'ready') {
      setDrawerTab('mockups');
      setDrawerOpen(true);
    }
    prevConceptsStatusRef.current = concepts.status;
  }, [concepts.status]);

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
    localDraftSeqRef.current += 1;
    hasUnsavedLocalRef.current = true;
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
    localDraftSeqRef.current += 1;
    hasUnsavedLocalRef.current = true;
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
    localDraftSeqRef.current += 1;
    hasUnsavedLocalRef.current = true;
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
  // One atomic step: append the delete and drop any conflicting
  // move/resize edit for the same element on the same route, so a single
  // Undo restores the element (and any prior move/resize) cleanly.
  const addDelete = useCallback(
    (del: DeleteMark): void =>
      commitDraft((d) => ({
        ...d,
        deletes: [...(d.deletes ?? []), del],
        edits: d.edits.filter(
          (e) => !(e.route === del.route && e.target.selector === del.target.selector),
        ),
      })),
    [commitDraft],
  );
  const removeDelete = useCallback(
    (id: string): void =>
      commitDraft((d) => ({
        ...d,
        deletes: (d.deletes ?? []).filter((del) => del.id !== id),
      })),
    [commitDraft],
  );
  const addAddition = useCallback(
    (shape: AddedShape): void =>
      commitDraft((d) => ({ ...d, additions: [...(d.additions ?? []), shape] })),
    [commitDraft],
  );
  const updateAddition = useCallback(
    (shape: AddedShape): void =>
      commitDraft((d) => ({
        ...d,
        additions: (d.additions ?? []).map((a) => (a.id === shape.id ? shape : a)),
      })),
    [commitDraft],
  );
  const removeAddition = useCallback(
    (id: string): void =>
      commitDraft((d) => ({
        ...d,
        additions: (d.additions ?? []).filter((a) => a.id !== id),
      })),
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
      d.edits.length === 0 &&
      (d.deletes ?? []).length === 0 &&
      d.pins.length === 0 &&
      (d.additions ?? []).length === 0
        ? d
        : { ...d, edits: [], deletes: [], pins: [], additions: [] },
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
    localDraftSeqRef.current += 1;
    hasUnsavedLocalRef.current = true;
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

  const toggleReviewActive = useCallback((): void => {
    setReviewActive((current) => {
      if (!current) {
        setDrawerTab('review');
        setDrawerOpen(true);
      }
      return !current;
    });
  }, []);

  /**
   * Dev-only live-motion sheet inside the app iframe: while the agent is
   * working, every save glides instead of snapping. Same-origin only, and
   * every `contentDocument` access is guarded so a cross-origin or unloaded
   * frame never throws.
   */
  const applyLiveMotion = useCallback((enabled: boolean): void => {
    let doc: Document | null;
    try {
      doc = iframeRef.current?.contentDocument ?? null;
    } catch {
      return;
    }
    if (doc === null) return;
    try {
      const existing = doc.getElementById(LIVE_MOTION_STYLE_ID);
      if (!enabled) {
        existing?.remove();
        return;
      }
      if (existing !== null) return;
      const head = doc.head;
      if (head === null || head === undefined) return;
      const style = doc.createElement('style');
      style.id = LIVE_MOTION_STYLE_ID;
      style.textContent = LIVE_MOTION_CSS;
      head.appendChild(style);
    } catch {
      /* iframe mid-navigation: the next load re-applies the sheet */
    }
  }, []);

  const working = reviewState.status === 'working';
  const workingRoutes = reviewState.workingRoutes ?? [];
  const currentNormalizedRoute = normalizeRoutePath(routePath);
  const workingOnCurrentRoute =
    working && (workingRoutes.length === 0 || workingRoutes.includes(currentNormalizedRoute));

  // Keep the live-motion sheet in sync with the working state, and make sure
  // it is gone once the round is no longer being edited (or on unmount).
  useEffect(() => {
    applyLiveMotion(workingOnCurrentRoute);
    return () => applyLiveMotion(false);
  }, [applyLiveMotion, workingOnCurrentRoute]);

  const onIframeLoad = useCallback((): void => {
    attachThemeObserver();
    syncFromIframe();
    applyLiveMotion(workingOnCurrentRoute);
  }, [applyLiveMotion, attachThemeObserver, syncFromIframe, workingOnCurrentRoute]);

  /**
   * Smooth Send Feedback flow: leave Review & Edit, open Compare, and pin
   * the just-reviewed round to the left phone so Latest (Live) on the
   * right keeps streaming the agent's edits via HMR.
   */
  const handleFeedbackSubmitted = useCallback(
    (submittedRound: number): void => {
      setReviewActive(false);
      setComparePref(true);
      setManualLeftByRoute((prev) => ({ ...prev, [routePath]: submittedRound }));
    },
    [routePath],
  );

  /** Left preview load: resync route (when linked) and theme into the frame. */
  const onLeftIframeLoad = useCallback((): void => {
    try {
      if (routeSynced) {
        leftIframeRef.current?.contentWindow?.postMessage(
          { type: 'bm:navigate', route: routePath },
          window.location.origin,
        );
      }
    } catch {
      /* frame mid-navigation: route sync effect resyncs */
    }
    try {
      leftIframeRef.current?.contentWindow?.postMessage(
        { type: 'bm:set-theme', mode: theme },
        window.location.origin,
      );
    } catch {
      /* frame mid-navigation: theme sync effect resyncs */
    }
  }, [routePath, routeSynced, theme]);

  /** One iPhone hardware frame (scaled) around arbitrary screen content. */
  const renderPhoneFrame = (screenContent: ReactNode): ReactElement => (
    <div className="bm-devphone-phone" style={{ transform: `scale(${scale})` }}>
      <span className="bm-devphone-hw bm-devphone-hw-action" aria-hidden="true" />
      <span className="bm-devphone-hw bm-devphone-hw-vol-up" aria-hidden="true" />
      <span className="bm-devphone-hw bm-devphone-hw-vol-down" aria-hidden="true" />
      <span className="bm-devphone-hw bm-devphone-hw-power" aria-hidden="true" />
      <span className="bm-devphone-hw bm-devphone-hw-camera" aria-hidden="true" />
      <div className="bm-devphone-frame">
        <div className="bm-devphone-bezel">
          <div className="bm-devphone-screen">
            {screenContent}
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
  );

  const leftCaption =
    leftVersion !== null
      ? `${versionLabel(leftVersion, t)}${leftVersion.commitSha ? ` (${leftVersion.commitSha.slice(0, 7)})` : ''} · ${routePath}${leftVersion.summary ? ` · ${leftVersion.summary}` : ''}`
      : t.noPreviousVersion;

  const rightCaption = `${t.latestLive}${gitInfo.headSha ? ` (${gitInfo.headSha.slice(0, 7)})` : ''} · ${routePath}`;

  /** Live app screen (right phone in compare mode, the only phone otherwise). */
  const liveScreenContent = (
    <>
      {workingOnCurrentRoute ? (
        <div className="bm-devphone-working-banner" role="status" aria-live="polite">
          <span className="bm-devphone-dot" aria-hidden="true" />
          <span>
            {t.agentWorking}
            {reviewState.summary ? ` · ${reviewState.summary}` : ''}
          </span>
        </div>
      ) : null}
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
        lang={lang}
        iframeRef={iframeRef}
        scale={scale}
        reviewActive={reviewActive}
        mode={reviewMode}
        onModeChange={setReviewMode}
        routePath={routePath}
        theme={theme}
        edits={draft.edits}
        deletes={draft.deletes ?? []}
        additions={draft.additions ?? []}
        additionShapeKind={addShapeKind}
        pins={draft.pins}
        selected={selected}
        onSelect={handleSelect}
        onAddEdit={addEdit}
        onUpdateEdit={updateEdit}
        onRemoveEdit={removeEdit}
        onAddDelete={addDelete}
        onRemoveDelete={removeDelete}
        onAddAddition={addAddition}
        onUpdateAddition={updateAddition}
        onRemoveAddition={removeAddition}
        onAddPin={addPin}
        onUpdatePin={updatePin}
        onRemovePin={removePin}
        onUndo={undoReview}
        onRedo={redoReview}
      />
    </>
  );

  /**
   * Previous-version screen (left phone in compare mode): the live
   * interactive preview build when available, the captured still while its
   * build runs (or on older backends), else the snapshot prompt.
   */
  const leftScreenContent = (
    <>
      {leftIsInteractive && leftVersion !== null ? (
        <>
          <iframe
            key={leftVersion.commitSha ?? leftVersion.round}
            ref={leftIframeRef}
            className="bm-devphone-iframe"
            src={leftPreviewSrc ?? undefined}
            title={`Previous version ${versionLabel(leftVersion, t)} — interactive preview`}
            width={SCREEN_WIDTH}
            height={SCREEN_HEIGHT}
            onLoad={onLeftIframeLoad}
          />
          <span className="bm-devphone-compare-fallback">{t.interactiveBadge}</span>
        </>
      ) : leftIsBuilding && leftVersion !== null ? (
        leftShot.path !== null ? (
          <>
            <img
              className="bm-devphone-compare-shot"
              src={assetUrl(leftShot.path)}
              alt={`Previous version — ${leftCaption}`}
            />
            <span className="bm-devphone-compare-building" role="status">
              {t.buildingInteractivePreview}
            </span>
          </>
        ) : (
          <div className="bm-devphone-compare-empty">
            <span className="bm-devphone-updating" role="status">
              <span className="bm-devphone-dot" aria-hidden="true" />
              {t.buildingInteractivePreviewFor(leftVersion.round)}
            </span>
          </div>
        )
      ) : leftShot.path !== null ? (
        <img
          className="bm-devphone-compare-shot"
          src={assetUrl(leftShot.path)}
          alt={`Previous version — ${leftCaption}`}
        />
      ) : capturing !== null && capturing.route === routePath ? (
        <div className="bm-devphone-compare-empty">
          <span className="bm-devphone-updating" role="status">
            <span className="bm-devphone-dot" aria-hidden="true" />
            {t.autoCapturingSnapshot(routePath)}
          </span>
        </div>
      ) : (
        <div className="bm-devphone-compare-empty">
          <p>{t.noSnapshotForRoute(routePath)}</p>
        </div>
      )}
      {!leftIsInteractive && !leftIsBuilding && leftShot.badge !== null ? (
        <span className="bm-devphone-compare-fallback">{leftShot.badge}</span>
      ) : null}
    </>
  );

  return (
    <div className="bm-devphone-studio bm-devphone-shell" data-theme={theme}>
      <div className="bm-devphone-workspace">
        {compareActive ? (
          <aside
            className={`bm-devphone-versions${versionsCollapsed ? ' is-collapsed' : ''}`}
            aria-label={t.versionsAria}
          >
            <div className="bm-devphone-versions-head">
              {!versionsCollapsed ? (
                <>
                  <span className="bm-devphone-versions-title">{t.versions}</span>
                  <span className="bm-devphone-count">{sessionVersions.length}</span>
                </>
              ) : null}
              <button
                type="button"
                className="bm-devphone-versions-toggle"
                aria-expanded={!versionsCollapsed}
                aria-label={versionsCollapsed ? t.expandVersions : t.collapseVersions}
                onClick={() => setVersionsCollapsed((current) => !current)}
              >
                {versionsCollapsed ? '›' : '‹'}
              </button>
            </div>
            {!versionsCollapsed ? (
              <div className="bm-devphone-versions-subhead">
                <span className="bm-devphone-versions-route" title={routePath}>
                  {routePath}
                </span>
                <div
                  className="bm-devphone-versions-scope"
                  role="group"
                  aria-label={t.versionScopeAria}
                >
                  <button
                    type="button"
                    aria-pressed={versionScope === 'page'}
                    onClick={() => setVersionScope('page')}
                  >
                    {t.thisPage}
                  </button>
                  <button
                    type="button"
                    aria-pressed={versionScope === 'all'}
                    onClick={() => setVersionScope('all')}
                  >
                    {t.allScope}
                  </button>
                </div>
              </div>
            ) : null}
            {!versionsCollapsed ? (
              visibleVersions.length === 0 ? (
                <p className="bm-devphone-versions-empty">
                  {capturing !== null && capturing.route === routePath
                    ? t.autoCapturingRoute(routePath)
                    : t.noVersionsForRoute(routePath)}
                </p>
              ) : (
                <ol className="bm-devphone-versions-list">
                  {visibleVersions.map((round) => (
                    <li key={round.round}>
                      <button
                        type="button"
                        className={`bm-devphone-version${round.round === leftRound ? ' is-active' : ''}`}
                        aria-pressed={round.round === leftRound}
                        onClick={() =>
                          setManualLeftByRoute((prev) => ({ ...prev, [routePath]: round.round }))
                        }
                      >
                        <span className="bm-devphone-version-row">
                          <span className="bm-devphone-version-name">{versionLabel(round, t)}</span>
                          <span className="bm-devphone-version-status" data-status={round.status}>
                            {statusLabel(round.status, t)}
                          </span>
                        </span>
                        {round.summary ? (
                          <span className="bm-devphone-version-summary">{round.summary}</span>
                        ) : null}
                        <span className="bm-devphone-version-meta">
                          <span>{formatShortTime(round.createdAt)}</span>
                          {round.commitSha ? (
                            <span className="bm-devphone-version-sha">
                              {round.commitSha.slice(0, 7)}
                            </span>
                          ) : null}
                          {round.hasPreviewBuild === true ? (
                            <span className="bm-devphone-version-live">{t.versionLive}</span>
                          ) : null}
                          {buildingPreview?.round === round.round ? (
                            <span className="bm-devphone-version-live is-building">
                              {t.versionBuilding}
                            </span>
                          ) : null}
                          {capturing !== null &&
                          capturing.round === round.round &&
                          capturing.route === routePath ? (
                            <span className="bm-devphone-version-capturing">
                              {t.versionCapturing}
                            </span>
                          ) : null}
                          {versionScope === 'all' && !hasRouteShot(round, routePath) ? (
                            <span>{t.noShotForPage}</span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              )
            ) : null}
          </aside>
        ) : null}
        <div className="bm-devphone-center">
          <div className="bm-devphone-toolbar">
            <div className="bm-devphone-pill" role="toolbar" aria-label={t.toolbarAria}>
              <span
                className={`bm-devphone-live${healthy ? ' is-live' : ' is-down'}`}
                role="status"
                aria-live="polite"
              >
                <span className="bm-devphone-dot" aria-hidden="true" />
                {healthy ? t.live : t.reconnecting}
              </span>
              {workingOnCurrentRoute ? (
                <>
                  <span
                    className="bm-devphone-agent is-working"
                    role="status"
                    title={reviewState.summary !== '' ? reviewState.summary : t.agentWorking}
                  >
                    <span className="bm-devphone-dot" aria-hidden="true" />
                    {t.agentWorking}
                  </span>
                  <button type="button" className="bm-devphone-btn" onClick={unlockReview}>
                    {t.unlock}
                  </button>
                </>
              ) : reviewState.status === 'ready' ? (
                <span className="bm-devphone-agent is-ready" role="status">
                  {t.readyRound(reviewState.round)}
                </span>
              ) : reviewState.status === 'changes_requested' ? (
                <span className="bm-devphone-agent is-changes" role="status">
                  {t.changesRequestedRound(reviewState.round)}
                </span>
              ) : reviewState.status === 'approved' ? (
                <span className="bm-devphone-agent is-ready" role="status">
                  {t.approvedRound(reviewState.round)}
                </span>
              ) : (
                <span className="bm-devphone-agent is-idle" role="status">
                  {t.idle}
                </span>
              )}
              {listener !== null ? (
                <span
                  className="bm-devphone-listener-pill dp-listener-pill"
                  role="status"
                  title={t.aiConnectedTitle(listener.agent)}
                >
                  <span className="bm-devphone-listener-dot dp-listener-dot" aria-hidden="true" />
                  {t.aiConnected}
                </span>
              ) : null}
              {fileActive ? (
                <span className="bm-devphone-updating" role="status">
                  <span className="bm-devphone-dot" aria-hidden="true" />
                  {t.updating}
                </span>
              ) : null}
              {capturing !== null ? (
                <span className="bm-devphone-updating" role="status">
                  <span className="bm-devphone-dot" aria-hidden="true" />
                  {t.snapshottingRoute(capturing.route)}
                </span>
              ) : null}
              {buildingPreview !== null ? (
                <span className="bm-devphone-updating" role="status">
                  <span className="bm-devphone-dot" aria-hidden="true" />
                  {t.buildingVersion(buildingPreview.round)}
                </span>
              ) : null}
              <span className="bm-devphone-route" title={routePath}>
                {routePath}
              </span>
              <button type="button" className="bm-devphone-btn" onClick={toggleTheme}>
                {theme === 'dark' ? t.light : t.dark}
              </button>
              <select
                className="bm-devphone-lang-select"
                aria-label="Reviewer language"
                value={lang}
                onChange={(event) => setLang(event.target.value as typeof lang)}
              >
                {REVIEW_LANG_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="bm-devphone-btn"
                aria-pressed={!fitMode}
                onClick={() => setFitMode((current) => !current)}
              >
                {fitMode ? '100%' : t.fit}
              </button>
              <button type="button" className="bm-devphone-btn" onClick={reloadIframe}>
                {t.reload}
              </button>
              <button
                type="button"
                className="bm-devphone-btn"
                aria-pressed={compareActive}
                title={t.compareTitle}
                onClick={() => setComparePref(compareActive ? false : true)}
              >
                {compareActive ? t.single : t.compare}
              </button>
              <button
                type="button"
                className="bm-devphone-btn is-accent"
                disabled={signInState === 'busy'}
                onClick={() => void devSignIn()}
              >
                {signInState === 'busy' ? t.signingIn : t.devSignIn}
              </button>
              <button
                type="button"
                className={`bm-devphone-btn bm-devphone-review-btn${reviewActive ? ' is-active' : ''}${reviewState.status === 'ready' && !reviewActive ? ' is-ready' : ''}`}
                aria-pressed={reviewActive}
                title={t.reviewEditTitle}
                onClick={toggleReviewActive}
              >
                {t.reviewEdit}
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
                {t.history}
                {rounds.length > 0 ? (
                  <span className="bm-devphone-count">{rounds.length}</span>
                ) : null}
              </button>
              <button
                type="button"
                className="bm-devphone-btn"
                aria-pressed={drawerOpen && drawerTab === 'mockups'}
                title={t.tabMockups}
                onClick={() => {
                  if (drawerOpen && drawerTab === 'mockups') {
                    setDrawerOpen(false);
                  } else {
                    setDrawerTab('mockups');
                    setDrawerOpen(true);
                  }
                }}
              >
                {t.tabMockups}
                {concepts.status === 'ready' ||
                concepts.status === 'requested' ||
                concepts.status === 'regenerating' ? (
                  <span
                    className="bm-devphone-count bm-devphone-count-dot"
                    data-status={concepts.status}
                  />
                ) : null}
              </button>
              {signInState === 'error' && signInMessage !== null ? (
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
                aria-label={t.reviewToolsAria}
              >
                <button
                  type="button"
                  className="bm-devphone-btn"
                  aria-pressed={reviewMode === 'use'}
                  onClick={() => setReviewMode('use')}
                >
                  {t.modeUse} <span className="bm-devphone-kbd">(U)</span>
                </button>
                <button
                  type="button"
                  className="bm-devphone-btn"
                  aria-pressed={reviewMode === 'edit'}
                  onClick={() => setReviewMode('edit')}
                >
                  {t.modeEdit} <span className="bm-devphone-kbd">(E)</span>
                </button>
                <button
                  type="button"
                  className="bm-devphone-btn"
                  aria-pressed={reviewMode === 'add'}
                  onClick={() => setReviewMode('add')}
                >
                  {t.modeAdd} <span className="bm-devphone-kbd">(A)</span>
                </button>
                {reviewMode === 'add' ? (
                  <span
                    className="bm-devphone-shape-picker"
                    role="group"
                    aria-label={t.shapePickerAria}
                  >
                    {SHAPE_KINDS.map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className="bm-devphone-btn"
                        aria-pressed={addShapeKind === kind}
                        onClick={() => setAddShapeKind(kind)}
                      >
                        {shapeLabel(kind, t)}
                      </button>
                    ))}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="bm-devphone-btn"
                  aria-pressed={reviewMode === 'pin'}
                  onClick={() => setReviewMode('pin')}
                >
                  {t.modePin} <span className="bm-devphone-kbd">(P)</span>
                </button>
                <button
                  type="button"
                  className="bm-devphone-btn"
                  disabled={!canUndo}
                  onClick={undoReview}
                >
                  {t.undo}
                </button>
                <button
                  type="button"
                  className="bm-devphone-btn"
                  disabled={!canRedo}
                  onClick={redoReview}
                >
                  {t.redo}
                </button>
                <button type="button" className="bm-devphone-btn" onClick={resetAllReview}>
                  {t.resetAll}
                </button>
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
                  {t.reviewPanel}
                </button>
              </div>
            </div>
          ) : null}
          <main className="bm-devphone-stage" ref={stageRef}>
            {compareActive ? (
              <div className="bm-devphone-compare">
                <div className="bm-devphone-compare-col">
                  <div className="bm-devphone-compare-caption" title={leftCaption}>
                    {leftCaption}
                  </div>
                  <div
                    className="bm-devphone-scalebox"
                    style={{ width: PHONE_WIDTH * scale, height: PHONE_HEIGHT * scale }}
                  >
                    {renderPhoneFrame(leftScreenContent)}
                  </div>
                </div>
                <div className="bm-devphone-compare-mid">
                  <div className="bm-devphone-compare-arrow" aria-hidden="true">
                    →
                  </div>
                  <button
                    type="button"
                    className="bm-devphone-btn bm-devphone-compare-sync"
                    aria-pressed={routeSynced}
                    title={t.syncRouteTitle}
                    onClick={() => setRouteSynced((v) => !v)}
                  >
                    {routeSynced ? t.synced : t.unlinked}
                  </button>
                </div>
                <div className="bm-devphone-compare-col">
                  <div className="bm-devphone-compare-caption" title={rightCaption}>
                    {rightCaption}
                  </div>
                  <div
                    className="bm-devphone-scalebox"
                    style={{ width: PHONE_WIDTH * scale, height: PHONE_HEIGHT * scale }}
                  >
                    {renderPhoneFrame(liveScreenContent)}
                  </div>
                </div>
              </div>
            ) : (
              <div
                className="bm-devphone-scalebox"
                style={{ width: PHONE_WIDTH * scale, height: PHONE_HEIGHT * scale }}
              >
                {renderPhoneFrame(liveScreenContent)}
              </div>
            )}
            <button
              type="button"
              className={`bm-concepts-bubble${conceptsOpen ? ' is-active' : ''}${concepts.status === 'ready' ? ' is-ready' : ''}${concepts.status === 'requested' || concepts.status === 'regenerating' ? ' is-working' : ''}`}
              aria-pressed={conceptsOpen}
              aria-label={t.conceptsBubbleTitle}
              title={t.conceptsBubbleTitle}
              data-status={concepts.status}
              onClick={() => setConceptsOpen((current) => !current)}
            >
              <span className="bm-concepts-bubble-icon" aria-hidden="true">
                ✦
              </span>
              <span className="bm-concepts-bubble-label">
                {concepts.status === 'requested' || concepts.status === 'regenerating'
                  ? t.conceptsBubbleDesigning
                  : concepts.status === 'ready'
                    ? t.conceptsBubbleReady
                    : t.conceptsBubbleGenerate}
              </span>
              {concepts.status === 'ready' ||
              concepts.status === 'requested' ||
              concepts.status === 'regenerating' ? (
                <span className="bm-concepts-bubble-dot" aria-hidden="true" />
              ) : null}
            </button>
          </main>
        </div>
        {drawerOpen ? (
          <ReviewDrawer
            lang={lang}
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
            onUpdateAddition={updateAddition}
            onRemoveAddition={removeAddition}
            onAfterRevert={reloadIframe}
            onFeedbackSubmitted={handleFeedbackSubmitted}
            listener={listener}
            concepts={concepts}
            onConceptsChange={handleConceptsChange}
            onOpenConceptsModal={() => setConceptsOpen(true)}
          />
        ) : null}
      </div>
      {conceptsOpen ? (
        <DesignConceptsModal
          lang={lang}
          concepts={concepts}
          route={routePath}
          theme={theme}
          listener={listener}
          onClose={() => setConceptsOpen(false)}
          onConceptsChange={handleConceptsChange}
        />
      ) : null}
    </div>
  );
}
