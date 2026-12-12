/**
 * Right-hand review studio drawer (360px, dev-only). Review tab: counts,
 * route-grouped moves/removals/added-shapes/pins with inline editing, the round
 * note, and sticky Approve / Send Feedback actions (screenshots are
 * captured and composited via `renderAnnotatedCanvas`). History tab:
 * rounds newest-first with lazy diff loading, before/annotated thumbnails,
 * and guarded revert. All backend calls fail gracefully into an inline
 * error banner — the drawer stays usable when the plugin is absent.
 */
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';

import { renderAnnotatedCanvas } from './elementInspector';
import { getReviewStrings, useReviewLang } from './reviewI18n';
import type { ReviewLang, ReviewStrings } from './reviewI18n';
import type {
  AddedShape,
  BasicShapeKind,
  DrawerTab,
  ElementIdentity,
  GalleryItem,
  GitInfo,
  PinCategory,
  ReviewDraft,
  ReviewListenerInfo,
  ReviewPin,
  ReviewSelection,
  ReviewSelectionKind,
  ReviewTheme,
  RoundRecord,
  ScreenshotInput,
} from './reviewTypes';

export interface ReviewDrawerProps {
  /** Reviewer language; falls back to the stored choice when omitted. */
  lang?: ReviewLang;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  draft: ReviewDraft;
  rounds: RoundRecord[];
  git: GitInfo;
  theme: ReviewTheme;
  currentRoute: string;
  selected: ReviewSelection;
  onSelect: (selection: ReviewSelection) => void;
  onNavigate: (route: string) => void;
  onGeneralNoteChange: (note: string) => void;
  onUpdatePin: (pin: ReviewPin) => void;
  onRemovePin: (id: string) => void;
  onRemoveEdit: (id: string) => void;
  onRemoveDelete: (id: string) => void;
  onUpdateAddition: (shape: AddedShape) => void;
  onRemoveAddition: (id: string) => void;
  onAfterRevert: () => void;
  onFeedbackSubmitted?: (round: number) => void;
  listener?: ReviewListenerInfo | null;
  /** Generated mockup/design images published to the reviewer gallery. */
  gallery: GalleryItem[];
  onGalleryChange: (next: GalleryItem[]) => void;
}

interface FeedbackResponse {
  round: number;
}

interface ApproveResponse {
  round: number;
  prSummary: string;
}

interface DiffInfo {
  round: number;
  commitSha: string | null;
  parentSha: string | null;
  diffStat: string;
  filesChanged: string[];
  diffText: string;
}

const PIN_CATEGORIES: PinCategory[] = ['change', 'remove', 'keep', 'note'];
type BusyAction = 'feedback' | 'approve' | 'revert' | null;

const GALLERY_REMOVE_URL = '/__dev-review/gallery/remove';
const GALLERY_CLEAR_URL = '/__dev-review/gallery/clear';

interface GalleryResponse {
  items: GalleryItem[];
}

/** Server error message for a failed response, falling back to the status. */
async function responseErrorMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (data !== null && typeof data === 'object' && 'error' in data) {
      const parsed = data as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error !== '') return parsed.error;
    }
  } catch {
    /* non-JSON error body: fall through to the status below */
  }
  return `Request failed (${response.status})`;
}

/**
 * POSTs JSON to a dev-review endpoint and returns the parsed body. Bounded by
 * an {@link AbortController} timeout (default 15s) so a stalled or dropped
 * connection can never leave the caller hanging (e.g. on "Sending...").
 */
async function postJson<T>(url: string, body: unknown, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await responseErrorMessage(response));
    return (await response.json()) as T;
  } catch (caught) {
    if (timedOut) throw new Error('Request timed out — please retry.', { cause: caught });
    throw caught;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GETs JSON from a dev-review endpoint and returns the parsed body. Bounded
 * by an {@link AbortController} timeout (default 15s), like {@link postJson}.
 */
async function getJson<T>(url: string, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await responseErrorMessage(response));
    return (await response.json()) as T;
  } catch (caught) {
    if (timedOut) throw new Error('Request timed out — please retry.', { cause: caught });
    throw caught;
  } finally {
    clearTimeout(timer);
  }
}

/** Signed delta label, e.g. `+12` / `-8`. */
function signed(value: number): string {
  return value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`;
}

/** Asset URL for a stored round screenshot (`before`/`annotated` paths). */
function assetUrl(path: string): string {
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/__dev-review/asset?path=${encoded}`;
}

/**
 * Finds a cached `before` screenshot path for `route` in earlier rounds,
 * newest first. When `branch` is set only rounds from that branch match.
 * An exact theme match wins; otherwise the newest shot for the route (any
 * theme) is used. Returns null when no cached shot exists.
 */
export function findCachedShotPath(
  rounds: RoundRecord[],
  branch: string | null | undefined,
  route: string,
  theme: ReviewTheme,
): string | null {
  const candidates = [...rounds]
    .filter((round) => !branch || round.branch === branch)
    .sort((a, b) => b.round - a.round);
  const matches = candidates.flatMap((round) =>
    (round.screenshots ?? []).filter((shot) => shot.route === route && shot.beforePath),
  );
  const found = matches.find((shot) => shot.theme === theme) ?? matches[0];
  return found?.beforePath ?? null;
}

/**
 * Fetches a stored screenshot asset and converts it to a PNG data URL.
 * Returns null on any error or when the load takes over 1500ms, so sending
 * feedback never blocks on a slow asset fetch.
 */
export async function fetchAssetAsDataUrl(assetPath: string): Promise<string | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, 1500);
  });
  const load = (async (): Promise<string | null> => {
    const response = await fetch(assetUrl(assetPath), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.onabort = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  })();
  try {
    return await Promise.race([load, timeout]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Short commit SHA for display (7 chars), or an em dash when absent. */
function shortSha(sha: string | null): string {
  return sha !== null && sha !== '' ? sha.slice(0, 7) : '—';
}

/** Locale date-time label, falling back to the raw string. */
function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** Display name for an edit/delete target identity. */
function targetLabel(target: ElementIdentity): string {
  return target.componentName ?? target.tagName;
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

/** Localised label for a pin category. */
function pinCategoryLabel(category: PinCategory, strings: ReviewStrings): string {
  switch (category) {
    case 'change':
      return strings.pinCategoryChange;
    case 'remove':
      return strings.pinCategoryRemove;
    case 'keep':
      return strings.pinCategoryKeep;
    case 'note':
      return strings.pinCategoryNote;
  }
}

/** Localised badge text for a round status (the raw value stays in `data-status`). */
function statusLabel(status: RoundRecord['status'], strings: ReviewStrings): string {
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
  }
}

/**
 * Cache-busted asset URL for a gallery image. The `v` parameter is the item's
 * `createdAt`, so a re-published image path never serves a stale thumbnail.
 */
function galleryImageUrl(imagePath: string, cacheBust: string): string {
  return `/__dev-review/asset?path=${encodeURIComponent(imagePath)}&v=${encodeURIComponent(cacheBust)}`;
}

/** Alt text for a gallery image: `G3: caption`, or just the id without one. */
function galleryAlt(item: GalleryItem): string {
  return item.caption !== '' ? `${item.id}: ${item.caption}` : item.id;
}

/**
 * Gallery: a clean reference shelf of generated mockup/design images. It is
 * read-only by design — no request form, no approve/reject. Images arrive from
 * the AI in chat or from the Design Concepts modal; each one gets a short
 * monotonic id (`G1`, `G2`, …) so the reviewer can name it when asking for a
 * change. Backend failures (remove/clear) land in an inline error banner.
 */
function GalleryPanel(props: {
  gallery: GalleryItem[];
  onGalleryChange: (next: GalleryItem[]) => void;
  route: string;
  strings: ReviewStrings;
}): ReactElement {
  const { gallery, onGalleryChange, route, strings: t } = props;

  const [scope, setScope] = useState<'page' | 'all'>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  // Newest first, so a freshly published image lands at the top of the shelf.
  const ordered = [...gallery].sort((a, b) => {
    if (a.createdAt === b.createdAt) return a.id.localeCompare(b.id);
    return a.createdAt < b.createdAt ? 1 : -1;
  });
  const visibleItems = scope === 'page' ? ordered.filter((item) => item.route === route) : ordered;
  const activeIndex = openId === null ? -1 : visibleItems.findIndex((item) => item.id === openId);
  const activeItem = activeIndex >= 0 ? (visibleItems[activeIndex] ?? null) : null;

  const openAt = (index: number): void => {
    const item = visibleItems[index];
    if (item !== undefined) setOpenId(item.id);
  };

  // Arrow keys page through the open image (wrapping), Escape closes it.
  useEffect(() => {
    if (openId === null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpenId(null);
        return;
      }
      if (visibleItems.length <= 1) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        const prev = visibleItems[(activeIndex - 1 + visibleItems.length) % visibleItems.length];
        if (prev !== undefined) setOpenId(prev.id);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        const next = visibleItems[(activeIndex + 1) % visibleItems.length];
        if (next !== undefined) setOpenId(next.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openId, activeIndex, visibleItems]);

  const removeItem = async (id: string): Promise<void> => {
    setBusy(`remove:${id}`);
    setError(null);
    try {
      const res = await postJson<GalleryResponse>(GALLERY_REMOVE_URL, { id });
      onGalleryChange(res.items);
    } catch {
      setError(t.galleryRemoveFailed);
    } finally {
      setBusy(null);
    }
  };

  const clearAll = async (): Promise<void> => {
    setBusy('clear');
    setError(null);
    try {
      const res = await postJson<GalleryResponse>(GALLERY_CLEAR_URL, {});
      onGalleryChange(res.items);
    } catch {
      setError(t.galleryClearFailed);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bm-rev-drawer-body bm-rev-gallery">
      <div className="bm-rev-gallery-bar">
        <div className="bm-rev-gallery-scope" role="group" aria-label={t.galleryFilterAria}>
          <button type="button" aria-pressed={scope === 'page'} onClick={() => setScope('page')}>
            {t.galleryThisPage}
          </button>
          <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            {t.galleryAll}
          </button>
        </div>
        {gallery.length > 0 ? (
          <button
            type="button"
            className="bm-rev-gallery-clear"
            disabled={busy !== null}
            onClick={() => void clearAll()}
          >
            {t.galleryClearAll}
          </button>
        ) : null}
      </div>

      {error !== null ? (
        <div className="bm-rev-banner is-error" role="alert">
          {error}
        </div>
      ) : null}

      {gallery.length === 0 ? (
        <p className="bm-rev-empty">{t.galleryEmpty}</p>
      ) : visibleItems.length === 0 ? (
        <p className="bm-rev-empty">{t.galleryEmptyForRoute(route)}</p>
      ) : (
        <div className="bm-rev-gallery-grid">
          {visibleItems.map((item, index) => (
            <article key={item.id} className="bm-rev-gallery-card">
              <div className="bm-rev-gallery-card-head">
                <span className="bm-rev-gallery-id">{item.id}</span>
                <button
                  type="button"
                  className="bm-rev-gallery-remove"
                  aria-label={t.galleryRemove}
                  title={t.galleryRemove}
                  disabled={busy !== null}
                  onClick={() => void removeItem(item.id)}
                >
                  ✕
                </button>
              </div>
              <button type="button" className="bm-rev-gallery-thumb" onClick={() => openAt(index)}>
                <img
                  src={galleryImageUrl(item.imagePath, item.createdAt)}
                  alt={galleryAlt(item)}
                  loading="lazy"
                />
              </button>
              {item.caption !== '' ? (
                <p className="bm-rev-gallery-caption" title={item.caption}>
                  {item.caption}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      )}

      {activeItem !== null ? (
        <div
          className="bm-rev-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t.galleryLightboxLabel(activeItem.id)}
          onClick={() => setOpenId(null)}
        >
          <img
            src={galleryImageUrl(activeItem.imagePath, activeItem.createdAt)}
            alt={galleryAlt(activeItem)}
            onClick={(event) => event.stopPropagation()}
          />
          {visibleItems.length > 1 ? (
            <>
              <button
                type="button"
                className="bm-rev-lightbox-nav is-prev"
                aria-label={t.galleryPrev}
                onClick={(event) => {
                  event.stopPropagation();
                  openAt((activeIndex - 1 + visibleItems.length) % visibleItems.length);
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className="bm-rev-lightbox-nav is-next"
                aria-label={t.galleryNext}
                onClick={(event) => {
                  event.stopPropagation();
                  openAt((activeIndex + 1) % visibleItems.length);
                }}
              >
                ›
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="bm-rev-lightbox-close"
            aria-label={t.closeDrawer}
            onClick={() => setOpenId(null)}
          >
            ✕
          </button>
          <div className="bm-rev-lightbox-caption" onClick={(event) => event.stopPropagation()}>
            <span className="bm-rev-gallery-id">{activeItem.id}</span>
            {activeItem.caption !== '' ? (
              <span className="bm-rev-lightbox-caption-text">{activeItem.caption}</span>
            ) : null}
            {activeItem.route !== null ? (
              <span className="bm-rev-lightbox-route">{activeItem.route}</span>
            ) : null}
            <span className="bm-rev-lightbox-index">
              {activeIndex + 1} / {visibleItems.length}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ReviewDrawer(props: ReviewDrawerProps): ReactElement {
  const {
    lang: langProp,
    tab,
    onTabChange,
    onClose,
    draft,
    rounds,
    git,
    theme,
    currentRoute,
    selected,
    onSelect,
    onNavigate,
    onGeneralNoteChange,
    onUpdatePin,
    onRemovePin,
    onRemoveEdit,
    onRemoveDelete,
    onUpdateAddition,
    onRemoveAddition,
    onAfterRevert,
    onFeedbackSubmitted,
    listener,
    gallery,
    onGalleryChange,
  } = props;

  const [storedLang] = useReviewLang();
  const t = getReviewStrings(langProp ?? storedLang);

  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<{ round: number; direct: boolean } | null>(
    null,
  );
  const [approveSummary, setApproveSummary] = useState<string | null>(null);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [prCopied, setPrCopied] = useState(false);
  const [expandedRound, setExpandedRound] = useState<number | null>(null);
  const [diffs, setDiffs] = useState<Record<number, DiffInfo>>({});
  const [diffLoading, setDiffLoading] = useState<number | null>(null);
  const [confirmRevertRound, setConfirmRevertRound] = useState<number | null>(null);

  const isSelected = (kind: ReviewSelectionKind, id: string): boolean =>
    selected !== null && selected.kind === kind && selected.id === id;

  /** Jumps the iframe to the item's route and selects/focuses it. */
  const focusItem = (kind: ReviewSelectionKind, id: string, route: string): void => {
    if (route !== currentRoute) onNavigate(route);
    onSelect({ kind, id });
  };

  const copyPrSummaryText = (text: string): void => {
    setError(null);
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) {
      setError(t.clipboardUnavailable);
      return;
    }
    clipboard
      .writeText(text)
      .then(() => setPrCopied(true))
      .catch(() => setError(t.copyFailed));
  };

  const sendFeedback = async (): Promise<void> => {
    setBusy('feedback');
    setError(null);
    setPrCopied(false);
    setFeedbackNotice(null);
    try {
      const additions = draft.additions ?? [];
      const routes = [
        ...new Set([
          ...draft.edits.map((edit) => edit.route),
          ...(draft.deletes ?? []).map((del) => del.route),
          ...additions.map((addition) => addition.route),
          ...draft.pins.map((pin) => pin.route),
        ]),
      ];
      const touchedRoutes = routes.length > 0 ? routes : [currentRoute];
      // Reuse the auto-captured screenshot for each route instead of asking
      // the server for a fresh Playwright capture, which kept Send Feedback
      // busy for seconds. The cached asset loads in milliseconds.
      const screenshots: ScreenshotInput[] = await Promise.all(
        touchedRoutes.map(async (route) => {
          const overlays = {
            edits: draft.edits,
            deletes: draft.deletes ?? [],
            pins: draft.pins,
            additions,
            route,
          };
          try {
            const cachedPath = findCachedShotPath(rounds, git.branch, route, theme);
            const before = cachedPath !== null ? await fetchAssetAsDataUrl(cachedPath) : null;
            const annotated = await renderAnnotatedCanvas(before, overlays);
            return {
              route,
              theme,
              beforeDataUrl: before ?? annotated,
              annotatedDataUrl: annotated,
            };
          } catch {
            // Canvas/image capture failed for this route: fall back to the
            // wireframe rendering, and failing that submit without a
            // screenshot rather than aborting the whole feedback.
            try {
              const annotated = await renderAnnotatedCanvas(null, overlays);
              return {
                route,
                theme,
                beforeDataUrl: annotated,
                annotatedDataUrl: annotated,
              };
            } catch {
              return { route, theme, beforeDataUrl: null, annotatedDataUrl: null };
            }
          }
        }),
      );
      const result = await postJson<FeedbackResponse>('/__dev-review/feedback', {
        round: undefined,
        generalNote: draft.generalNote,
        edits: draft.edits,
        deletes: draft.deletes ?? [],
        additions,
        pins: draft.pins,
        screenshots,
      });
      setFeedbackNotice({
        round: result.round,
        direct: listener !== null && listener !== undefined,
      });
      onFeedbackSubmitted?.(result.round);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.sendingFeedbackFailed);
    } finally {
      setBusy(null);
    }
  };

  /** Opens the double-confirm dialog; approving only happens on confirm. */
  const openApproveConfirm = (): void => {
    setError(null);
    setPrCopied(false);
    setApproveConfirmOpen(true);
  };

  const closeApproveConfirm = (): void => {
    if (busy === 'approve') return;
    setApproveConfirmOpen(false);
  };

  const confirmApproveRound = async (): Promise<void> => {
    setBusy('approve');
    setError(null);
    setPrCopied(false);
    try {
      const result = await postJson<ApproveResponse>('/__dev-review/approve', {
        round: draft.round > 0 ? draft.round : undefined,
      });
      setApproveConfirmOpen(false);
      setApproveSummary(result.prSummary);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.approvingFailed);
    } finally {
      setBusy(null);
    }
  };

  // Escape closes the confirm dialog (unless a submission is in flight).
  useEffect(() => {
    if (!approveConfirmOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && busy !== 'approve') setApproveConfirmOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [approveConfirmOpen, busy]);

  const loadDiff = (round: number): void => {
    setDiffLoading(round);
    setError(null);
    getJson<DiffInfo>(`/__dev-review/diff?round=${round}`)
      .then((diff) => setDiffs((prev) => ({ ...prev, [round]: diff })))
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : t.loadingDiffFailed),
      )
      .finally(() => setDiffLoading(null));
  };

  const toggleRound = (round: number): void => {
    if (expandedRound === round) {
      setExpandedRound(null);
      return;
    }
    setExpandedRound(round);
    setConfirmRevertRound(null);
    if (diffs[round] === undefined) loadDiff(round);
  };

  const revertRound = (round: number): void => {
    setBusy('revert');
    setError(null);
    postJson<unknown>('/__dev-review/revert', { round })
      .then(() => {
        setConfirmRevertRound(null);
        onAfterRevert();
      })
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : t.revertingFailed),
      )
      .finally(() => setBusy(null));
  };

  const additions = draft.additions ?? [];
  const routes = [
    ...new Set([
      ...draft.edits.map((edit) => edit.route),
      ...(draft.deletes ?? []).map((del) => del.route),
      ...additions.map((addition) => addition.route),
      ...draft.pins.map((pin) => pin.route),
    ]),
  ];
  const hasItems =
    draft.edits.length + (draft.deletes ?? []).length + additions.length + draft.pins.length > 0;
  const sortedRounds = [...rounds].sort((a, b) => b.round - a.round);
  const revertBlockedReason = !git.isClean
    ? t.revertBlockedDirty
    : git.isMainBranch
      ? t.revertBlockedMain
      : null;

  return (
    <aside className="bm-rev-drawer" aria-label={t.drawerAria}>
      <div className="bm-rev-drawer-head">
        <div className="bm-rev-tabs" role="tablist" aria-label={t.drawerTabsAria}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'review'}
            className={tab === 'review' ? 'is-active' : undefined}
            onClick={() => onTabChange('review')}
          >
            {t.tabReview}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={tab === 'history' ? 'is-active' : undefined}
            onClick={() => onTabChange('history')}
          >
            {t.tabHistory}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'gallery'}
            className={tab === 'gallery' ? 'is-active' : undefined}
            onClick={() => onTabChange('gallery')}
          >
            {t.tabGallery}
            {gallery.length > 0 ? <span className="bm-rev-tab-count">{gallery.length}</span> : null}
          </button>
        </div>
        <button
          type="button"
          className="bm-rev-icon-btn"
          aria-label={t.closeDrawer}
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      {tab === 'review' ? (
        <>
          <div className="bm-rev-drawer-body">
            <div className="bm-rev-counts" role="status">
              <span>{t.movesCount(draft.edits.length)}</span>
              <span aria-hidden="true">·</span>
              <span>{t.removalsCount((draft.deletes ?? []).length)}</span>
              <span aria-hidden="true">·</span>
              <span>{t.addedShapesCount(additions.length)}</span>
              <span aria-hidden="true">·</span>
              <span>{t.pinsCount(draft.pins.length)}</span>
            </div>

            {!hasItems ? (
              <p className="bm-rev-empty">{t.emptyReview}</p>
            ) : (
              routes.map((route) => (
                <section key={route} className="bm-rev-route-group">
                  <h3 className="bm-rev-route-title" title={route}>
                    {route}
                  </h3>
                  {draft.edits.filter((edit) => edit.route === route).length > 0 ? (
                    <h4 className="bm-rev-route-title">{t.sectionLayoutMoves}</h4>
                  ) : null}
                  {draft.edits
                    .filter((edit) => edit.route === route)
                    .map((edit) => (
                      <div
                        key={edit.id}
                        className={`bm-rev-item${isSelected('edit', edit.id) ? ' is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('edit', edit.id, route)}
                        >
                          <span className="bm-rev-item-name">{targetLabel(edit.target)}</span>
                          <span className="bm-rev-item-meta" title={edit.target.selector}>
                            {edit.target.selector}
                          </span>
                          <span className="bm-rev-item-delta">
                            {`dx:${signed(edit.dx)} dy:${signed(edit.dy)} dw:${signed(edit.dw)} dh:${signed(edit.dh)}`}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={t.removeEditAria(targetLabel(edit.target))}
                          onClick={() => {
                            onRemoveEdit(edit.id);
                            if (isSelected('edit', edit.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  {(draft.deletes ?? []).filter((del) => del.route === route).length > 0 ? (
                    <h4 className="bm-rev-route-title">{t.sectionMarkedRemoval}</h4>
                  ) : null}
                  {(draft.deletes ?? [])
                    .filter((del) => del.route === route)
                    .map((del) => (
                      <div
                        key={del.id}
                        className={`bm-rev-item is-delete${isSelected('delete', del.id) ? ' is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('delete', del.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {targetLabel(del.target)}{' '}
                            <span className="bm-rev-tag-remove">{t.removeTag}</span>
                          </span>
                          <span className="bm-rev-item-meta" title={del.target.selector}>
                            {del.target.selector}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={t.undoRemovalAria(targetLabel(del.target))}
                          onClick={() => {
                            onRemoveDelete(del.id);
                            if (isSelected('delete', del.id)) onSelect(null);
                          }}
                        >
                          {t.undoRemoval}
                        </button>
                      </div>
                    ))}
                  {additions.filter((addition) => addition.route === route).length > 0 ? (
                    <h4 className="bm-rev-route-title">{t.sectionAddedShapes}</h4>
                  ) : null}
                  {additions
                    .filter((addition) => addition.route === route)
                    .map((addition) => (
                      <div
                        key={addition.id}
                        className={`bm-rev-item is-addition${isSelected('addition', addition.id) ? ' is-selected' : ''}`}
                      >
                        <span className="bm-rev-shape-badge">
                          {t.addedBadge(shapeLabel(addition.shape, t))}
                        </span>
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('addition', addition.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {addition.label.trim() !== ''
                              ? addition.label
                              : t.addedFallback(shapeLabel(addition.shape, t))}
                          </span>
                          <span className="bm-rev-item-meta">
                            {`${Math.round(addition.rect.x)}, ${Math.round(addition.rect.y)} · ${Math.round(addition.rect.width)}×${Math.round(addition.rect.height)}`}
                          </span>
                        </button>
                        <input
                          key={addition.id}
                          type="text"
                          className="bm-rev-addition-label-input"
                          defaultValue={addition.label}
                          placeholder={t.shapePurposePlaceholder}
                          aria-label={t.purposeForAddedAria(shapeLabel(addition.shape, t))}
                          onBlur={(event) => {
                            if (event.target.value !== addition.label) {
                              onUpdateAddition({ ...addition, label: event.target.value });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={t.deleteAddedAria(shapeLabel(addition.shape, t))}
                          onClick={() => {
                            onRemoveAddition(addition.id);
                            if (isSelected('addition', addition.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  {draft.pins.filter((pin) => pin.route === route).length > 0 ? (
                    <h4 className="bm-rev-route-title">{t.sectionCommentPins}</h4>
                  ) : null}
                  {draft.pins
                    .filter((pin) => pin.route === route)
                    .map((pin) => (
                      <div
                        key={pin.id}
                        className={`bm-rev-item is-pin${isSelected('pin', pin.id) ? ' is-selected' : ''}`}
                      >
                        <span className="bm-rev-pin-badge is-static" data-category={pin.category}>
                          {pin.number}
                        </span>
                        <button
                          type="button"
                          className="bm-rev-item-main"
                          onClick={() => focusItem('pin', pin.id, route)}
                        >
                          <span className="bm-rev-item-name">
                            {pin.target?.componentName ?? pin.target?.tagName ?? t.pinFallback}
                          </span>
                          <span className="bm-rev-item-meta">
                            {pin.target?.selector ?? `${Math.round(pin.x)}, ${Math.round(pin.y)}`}
                          </span>
                        </button>
                        <select
                          aria-label={t.categoryForPinAria(pin.number)}
                          value={pin.category}
                          onChange={(event) =>
                            onUpdatePin({
                              ...pin,
                              category: event.target.value as PinCategory,
                            })
                          }
                        >
                          {PIN_CATEGORIES.map((category) => (
                            <option key={category} value={category}>
                              {pinCategoryLabel(category, t)}
                            </option>
                          ))}
                        </select>
                        <input
                          key={pin.id}
                          type="text"
                          defaultValue={pin.comment}
                          placeholder={t.pinCommentPlaceholder}
                          aria-label={t.commentForPinAria(pin.number)}
                          onBlur={(event) => {
                            if (event.target.value !== pin.comment) {
                              onUpdatePin({ ...pin, comment: event.target.value });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="bm-rev-item-remove"
                          aria-label={t.deletePinAria(pin.number)}
                          onClick={() => {
                            onRemovePin(pin.id);
                            if (isSelected('pin', pin.id)) onSelect(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                </section>
              ))
            )}

            <label className="bm-rev-note-label" htmlFor="bm-rev-general-note">
              {t.generalNoteLabel}
            </label>
            <textarea
              id="bm-rev-general-note"
              className="bm-rev-note"
              rows={3}
              value={draft.generalNote}
              placeholder={t.generalNotePlaceholder}
              onChange={(event) => onGeneralNoteChange(event.target.value)}
            />
          </div>

          <div className="bm-rev-drawer-foot">
            {listener !== null && listener !== undefined ? (
              <div className="bm-rev-listener-status" role="status">
                <span className="bm-rev-listener-dot" aria-hidden="true" />
                {t.listenerConnected(listener.agent)}
              </div>
            ) : null}
            {error !== null ? (
              <div className="bm-rev-banner is-error" role="alert">
                {error}
              </div>
            ) : null}
            {feedbackNotice !== null ? (
              <div className="bm-rev-banner is-success" role="status">
                <span>
                  {feedbackNotice.direct
                    ? t.feedbackSentDirect
                    : t.feedbackSentRound(feedbackNotice.round)}
                </span>
              </div>
            ) : null}
            {approveSummary !== null ? (
              <div className="bm-rev-banner is-success">
                <span>{t.approvedBanner(draft.round)}</span>
                <button type="button" onClick={() => copyPrSummaryText(approveSummary)}>
                  {prCopied ? t.copied : t.copyPrSummary}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="bm-rev-btn is-approve"
              disabled={busy !== null}
              onClick={openApproveConfirm}
            >
              {busy === 'approve' ? t.approving : t.approveUi}
            </button>
            <button
              type="button"
              className="bm-rev-btn is-primary"
              disabled={busy !== null}
              onClick={() => void sendFeedback()}
            >
              {busy === 'feedback' ? t.sending : t.sendFeedback}
            </button>
          </div>
        </>
      ) : tab === 'history' ? (
        <div className="bm-rev-drawer-body">
          {error !== null ? (
            <div className="bm-rev-banner is-error" role="alert">
              {error}
            </div>
          ) : null}
          {sortedRounds.length === 0 ? (
            <p className="bm-rev-empty">{t.noRoundsYet}</p>
          ) : (
            sortedRounds.map((round) => {
              const expanded = expandedRound === round.round;
              const diff = diffs[round.round];
              return (
                <section key={round.round} className="bm-rev-round">
                  <button
                    type="button"
                    className="bm-rev-round-head"
                    aria-expanded={expanded}
                    onClick={() => toggleRound(round.round)}
                  >
                    <span className="bm-rev-round-badge" data-status={round.status}>
                      {statusLabel(round.status, t)}
                    </span>
                    <span className="bm-rev-round-main">
                      <span className="bm-rev-round-title">{t.roundTitle(round.round)}</span>
                      <span className="bm-rev-round-summary">
                        {round.summary || t.noSummaryYet}
                      </span>
                      <span className="bm-rev-round-meta">
                        {round.agent ?? '—'} · {shortSha(round.commitSha)} ·{' '}
                        {formatWhen(round.createdAt)}
                      </span>
                    </span>
                    <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                  </button>
                  {expanded ? (
                    <div className="bm-rev-round-detail">
                      {diffLoading === round.round ? (
                        <p className="bm-rev-empty">{t.loadingDiff}</p>
                      ) : diff !== undefined ? (
                        <>
                          {diff.diffStat !== '' ? (
                            <pre className="bm-rev-diffstat">{diff.diffStat}</pre>
                          ) : null}
                          {diff.filesChanged.length > 0 ? (
                            <ul className="bm-rev-files">
                              {diff.filesChanged.map((file) => (
                                <li key={file}>{file}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="bm-rev-empty">{t.noFileChanges}</p>
                          )}
                          {diff.diffText !== '' ? (
                            <details>
                              <summary>{t.fullDiff}</summary>
                              <pre className="bm-rev-difftext">{diff.diffText}</pre>
                            </details>
                          ) : null}
                        </>
                      ) : (
                        <p className="bm-rev-empty">{t.diffUnavailable}</p>
                      )}

                      {round.screenshots.length > 0 ? (
                        <div className="bm-rev-shots">
                          {round.screenshots.map((shot, index) => (
                            <div key={`${shot.route}-${index}`} className="bm-rev-shot-pair">
                              <div className="bm-rev-shot-caption">
                                {shot.route}
                                {shot.theme !== undefined ? ` · ${shot.theme}` : ''}
                              </div>
                              <div className="bm-rev-shot-row">
                                {shot.beforePath ? (
                                  <button
                                    type="button"
                                    className="bm-rev-shot"
                                    onClick={() =>
                                      window.open(assetUrl(shot.beforePath ?? ''), '_blank')
                                    }
                                  >
                                    <img
                                      src={assetUrl(shot.beforePath)}
                                      alt={`${t.beforeShot} — ${shot.route}`}
                                    />
                                    <span>{t.beforeShot}</span>
                                  </button>
                                ) : (
                                  <span className="bm-rev-shot is-missing">{t.noBeforeShot}</span>
                                )}
                                {shot.annotatedPath ? (
                                  <button
                                    type="button"
                                    className="bm-rev-shot"
                                    onClick={() =>
                                      window.open(assetUrl(shot.annotatedPath ?? ''), '_blank')
                                    }
                                  >
                                    <img
                                      src={assetUrl(shot.annotatedPath)}
                                      alt={`${t.annotatedShot} — ${shot.route}`}
                                    />
                                    <span>{t.annotatedShot}</span>
                                  </button>
                                ) : (
                                  <span className="bm-rev-shot is-missing">
                                    {t.noAnnotatedShot}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="bm-rev-empty">{t.noScreenshotsForRound}</p>
                      )}

                      {confirmRevertRound === round.round ? (
                        <div className="bm-rev-revert-confirm">
                          <span>{t.revertConfirmPrompt(round.round)}</span>
                          <button
                            type="button"
                            className="is-danger"
                            disabled={busy !== null}
                            onClick={() => revertRound(round.round)}
                          >
                            {busy === 'revert' ? t.reverting : t.confirmRevert}
                          </button>
                          <button type="button" onClick={() => setConfirmRevertRound(null)}>
                            {t.cancel}
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="bm-rev-btn is-danger-ghost"
                            disabled={revertBlockedReason !== null || busy !== null}
                            title={revertBlockedReason ?? undefined}
                            onClick={() => setConfirmRevertRound(round.round)}
                          >
                            {t.revertToRound(round.round)}
                          </button>
                          {revertBlockedReason !== null ? (
                            <span className="bm-rev-hint">{revertBlockedReason}</span>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })
          )}
        </div>
      ) : (
        <GalleryPanel
          gallery={gallery}
          onGalleryChange={onGalleryChange}
          route={currentRoute}
          strings={t}
        />
      )}

      {approveConfirmOpen ? (
        <div className="bm-rev-confirm-backdrop" onClick={() => closeApproveConfirm()}>
          <div
            className="bm-rev-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t.approveDialogTitle}
            onClick={(event) => event.stopPropagation()}
          >
            <h2 className="bm-rev-confirm-title">{t.approveDialogTitle}</h2>
            <div className="bm-rev-confirm-meta">
              <div className="bm-rev-confirm-meta-row">
                <span className="bm-rev-confirm-meta-label">{t.roundLabel}</span>
                <span className="bm-rev-confirm-meta-value">
                  {`${t.roundTitle(draft.round)} · v${draft.round}`}
                </span>
              </div>
              <div className="bm-rev-confirm-meta-row">
                <span className="bm-rev-confirm-meta-label">{t.branchLabel}</span>
                <span className="bm-rev-confirm-meta-value">{git.branch || '—'}</span>
              </div>
              <div className="bm-rev-confirm-meta-row">
                <span className="bm-rev-confirm-meta-label">{t.commitLabel}</span>
                <span className="bm-rev-confirm-meta-value">{shortSha(git.headSha)}</span>
              </div>
            </div>
            <p className="bm-rev-confirm-body">{t.approveDialogBody}</p>
            {error !== null ? (
              <p className="bm-rev-confirm-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="bm-rev-confirm-actions">
              <button type="button" disabled={busy !== null} onClick={() => closeApproveConfirm()}>
                {t.cancel}
              </button>
              <button
                type="button"
                className="bm-rev-confirm-approve"
                disabled={busy !== null}
                onClick={() => void confirmApproveRound()}
              >
                {busy === 'approve' ? t.approving : t.confirmApprove}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
