/** 搜尋 (WP2.5): live sections, recent searches and quick filters.
 *
 * The sheet drags like the other map sheets (`useSheetDrag`): it rests at
 * `full` (the whole search on screen) or at `half` (a mid-screen peek that
 * keeps the map above visible), a handle tap toggles the two, and a pull past
 * the dismiss line — or a fast downward flick — slides the whole search away.
 * Under `?parity=1` the v5 layout renders unchanged and dragging is off.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { mapFilterStore } from '../../map/filters';
import { SHEET_VELOCITY_PX_PER_MS, useSheetDrag } from '../map/useSheetDrag';
import { isParity } from '../onboarding/parity';

import { SearchPanel } from './SearchPanel';

/** Fallback sheet height (px) before measurement (jsdom / first frame). */
export const DEFAULT_SEARCH_SHEET_HEIGHT_PX = 640;
/** Share of the sheet height the `half` detent rests down (~58% visible). */
export const SEARCH_HALF_OFFSET_RATIO = 0.42;
/** A pull past this share of the sheet height dismisses the search. */
export const SEARCH_CLOSE_OFFSET_RATIO = 0.55;
/** Dismiss glide length before the route changes (matches the CSS spring). */
export const SEARCH_CLOSE_ANIMATION_MS = 260;

export type SearchSheetDetent = 'full' | 'half';
export type SearchSheetRelease = SearchSheetDetent | 'close';

export interface SearchSheetDetentMetrics {
  /** Measured sheet height (fallback when unmeasured). */
  readonly height: number;
  readonly fullY: number;
  readonly halfY: number;
  readonly closeY: number;
}

/**
 * Detent translateY offsets for a sheet of `sheetHeightPx`: full shows the
 * whole search (0), half rests 42% down so the map above stays visible, and
 * a pull past 55% of the height dismisses the search. Heights at or below
 * 200 px fall back to the default so a stale measurement still snaps sanely.
 */
export function computeSearchDetents(sheetHeightPx: number): SearchSheetDetentMetrics {
  const height = sheetHeightPx > 200 ? sheetHeightPx : DEFAULT_SEARCH_SHEET_HEIGHT_PX;
  return {
    height,
    fullY: 0,
    halfY: Math.round(height * SEARCH_HALF_OFFSET_RATIO),
    closeY: Math.round(height * SEARCH_CLOSE_OFFSET_RATIO),
  };
}

/**
 * Where a released search-sheet drag settles. A horizontally dominant
 * release stays where it is; a fast flick decides on its own (down closes,
 * up goes full); otherwise the live offset decides: past the dismiss line
 * the search closes, else it settles on the nearest resting detent.
 */
export function resolveSearchRelease(input: {
  current: SearchSheetDetent;
  currentOffsetY: number;
  velocityY: number;
  dx: number;
  dy: number;
  metrics: SearchSheetDetentMetrics;
}): SearchSheetRelease {
  const { current, currentOffsetY, velocityY, dx, dy, metrics } = input;
  if (Math.abs(dx) > Math.abs(dy)) return current;
  if (velocityY > SHEET_VELOCITY_PX_PER_MS) return 'close';
  if (velocityY < -SHEET_VELOCITY_PX_PER_MS) return 'full';
  if (currentOffsetY >= metrics.closeY) return 'close';
  const fullDistance = Math.abs(currentOffsetY - metrics.fullY);
  const halfDistance = Math.abs(currentOffsetY - metrics.halfY);
  return halfDistance < fullDistance ? 'half' : 'full';
}

export function MapSearchSheet() {
  const navigate = useNavigate();
  const parity = isParity();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [detent, setDetent] = useState<SearchSheetDetent>('full');
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const [sheetHeight, setSheetHeight] = useState<number | undefined>(undefined);
  const [sheetElement, setSheetElement] = useState<HTMLDivElement | null>(null);

  // The callback ref re-runs the observer when the sheet element is replaced.
  const sheetCallbackRef = useCallback((node: HTMLDivElement | null) => {
    sheetRef.current = node;
    setSheetElement(node);
  }, []);

  // Track the real sheet height so the detents scale on every phone; the
  // fallback keeps the stops sane before measurement (and in jsdom).
  useEffect(() => {
    if (sheetElement === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const height = sheetRef.current?.getBoundingClientRect().height ?? 0;
      if (height > 0) {
        setSheetHeight((prev) => (prev === height ? prev : height));
      }
    });
    observer.observe(sheetElement);
    return () => observer.disconnect();
  }, [sheetElement]);

  useEffect(
    () => () => {
      if (closeTimerRef.current !== undefined) window.clearTimeout(closeTimerRef.current);
    },
    [],
  );

  const metrics = computeSearchDetents(sheetHeight ?? 0);

  // Same close target as SearchPanel's × button (`navigate('/')`), after the
  // glide down so the whole search slides away instead of blinking out.
  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    mapFilterStore.setSearchText('');
    mapFilterStore.setAppliedQuery('');
    setClosing(true);
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    closeTimerRef.current = window.setTimeout(
      () => {
        void navigate('/');
      },
      reducedMotion ? 0 : SEARCH_CLOSE_ANIMATION_MS,
    );
  }, [navigate]);

  // A half sheet's body is not scrollable, so hand the gesture back with the
  // list at its top instead of leaving it scrolled off-screen.
  const showDetent = useCallback((next: SearchSheetDetent) => {
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
    setDetent(next);
  }, []);

  const sheetDrag = useSheetDrag({
    mode: detent === 'full' ? 'expanded' : 'normal',
    sheetRef,
    scrollRef,
    enabled: !parity,
    // The sheet is anchored at full height permanently and rests at a detent
    // via `transform` only (the drag hook owns the offset), so sliding glides
    // on the compositor with no height reflow and no gap above the tab bar.
    restOffsetPx: parity
      ? undefined
      : closing
        ? metrics.height
        : detent === 'half'
          ? metrics.halfY
          : metrics.fullY,
    dragBounds: parity ? undefined : { min: 0, max: metrics.height },
    compensateLockOffset: true,
    downwardOnly: detent === 'full',
    canStartDrag: (event) => {
      if (closingRef.current) return false;
      // Text fields keep native focus and selection: never start a drag there.
      const target = event.target instanceof Node ? event.target : null;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return false;
      }
      // From half, any vertical swipe anywhere on the sheet drags it.
      if (detent !== 'full') return true;
      // From full, a downward swipe inside the body scrolls the list first;
      // only at its top does it hand off to the sheet (the hook's touchmove
      // handoff takes over there too). The handle sits outside the scroller
      // and always drags.
      const scroller = scrollRef.current;
      if (scroller !== null && target !== null && scroller.contains(target)) {
        return scroller.scrollTop <= 1;
      }
      return true;
    },
    onRelease: ({ currentOffsetY, velocityY, dx, dy }) => {
      if (closingRef.current) return;
      const next = resolveSearchRelease({
        current: detent,
        currentOffsetY,
        velocityY,
        dx,
        dy,
        metrics,
      });
      if (next === 'close') {
        close();
        return;
      }
      if (next !== detent) showDetent(next);
    },
  });

  const sheetClass = [
    'sheet',
    'srch',
    parity ? '' : 'bm-srch-detents',
    parity || detent !== 'half' ? '' : 'bm-srch-half',
    sheetDrag.className.trim(),
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={sheetClass}
      style={sheetDrag.style}
      ref={sheetCallbackRef}
      onClickCapture={sheetDrag.onClickCapture}
      {...(parity ? {} : sheetDrag.dragProps)}
    >
      {parity ? (
        <span className="handle" />
      ) : (
        <button
          type="button"
          className="handle bm-srch-handle"
          aria-label={detent === 'half' ? '展開完整搜尋' : '收合搜尋'}
          aria-expanded={detent === 'full'}
          aria-controls="bm-srch-body"
          style={{ touchAction: 'none' }}
          onClick={() => {
            if (closingRef.current) return;
            showDetent(detent === 'full' ? 'half' : 'full');
          }}
        />
      )}
      <div className="bm-srch-sc" id="bm-srch-body" ref={scrollRef}>
        <SearchPanel placeholder="想吃什麼？" />
      </div>
    </div>
  );
}
