/**
 * Vertical drag for the map bottom sheets (`map-home` / `map-half`).
 *
 * Three states: normal (home sheet), collapsed (only the handle lip peeks
 * above the tab bar) and expanded (the `map-half` list). The hook only turns
 * a locked vertical pointer drag into a live `translateY` plus a release
 * decision; callers own the state (collapse) or the navigation.
 *
 * Drag area: attach `dragProps` to the handle and the header row only, never
 * to the horizontal chip scroller, and give those areas `touch-action: pan-x`
 * (CSS) so horizontal scrolling is never blocked. A drag locks only once the
 * pointer has moved vertically past the lock distance and the vertical axis
 * clearly dominates, so taps and horizontal swipes pass through untouched.
 * The synthetic click after a real drag is swallowed by `onClickCapture`.
 * Move/up/cancel are also tracked on `window` from pointerdown, so a fast
 * first swipe that leaves the slim handle before capture still locks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';

/** Pointer must move this far (px, strict) before a drag locks. */
export const SHEET_DRAG_LOCK_PX = 8;
/** A drag locks only when |dy| exceeds |dx| by this ratio. */
export const SHEET_DRAG_DIRECTION_RATIO = 1.2;
/** A released drag suppresses the trailing click only past this move (px). */
export const SHEET_CLICK_SUPPRESS_PX = 10;
/** Pull-up distance that leaves `normal` (px, strict). */
export const SHEET_PULL_UP_PX = 48;
/** Pull-down distance that collapses `normal` (px, strict). */
export const SHEET_PULL_DOWN_PX = 40;
/** Pull-up distance that restores `collapsed` (px, strict). */
export const SHEET_COLLAPSED_PULL_UP_PX = 32;
/** Pull-down distance that leaves `expanded` (px, strict). */
export const SHEET_EXPANDED_PULL_DOWN_PX = 56;
/** Flick speed that triggers on velocity alone (px/ms, strict). */
export const SHEET_VELOCITY_PX_PER_MS = 0.35;
/** Sample window for the release velocity (ms). */
export const SHEET_VELOCITY_WINDOW_MS = 100;
/** Visible lip height when collapsed (px). */
export const SHEET_LIP_PX = 32;
/** Collapsed translateY before the sheet is measured (px): the home sheet is
 * ~141 px tall, so 141 - 32 leaves only the lip above the tab bar. */
export const SHEET_COLLAPSED_FALLBACK_OFFSET_PX = 109;
/** Rubber-band damping applied past a drag bound. */
export const SHEET_RUBBER_FACTOR = 0.35;
/** How far `normal` can follow an upward drag before damping (px). */
export const SHEET_NORMAL_UP_LIMIT_PX = 160;
/** How far `expanded` can follow a downward drag before damping (px). */
export const SHEET_EXPANDED_DOWN_LIMIT_PX = 240;

export type SheetDragMode = 'normal' | 'collapsed' | 'expanded';

export type SheetReleaseDecision = 'pull-up' | 'pull-down' | 'snap-back';

export interface SheetReleaseInput {
  mode: SheetDragMode;
  /** Total vertical displacement since pointerdown (px, down is +). */
  dy: number;
  /** Total horizontal displacement since pointerdown (px). */
  dx: number;
  /** Recent vertical velocity (px/ms, down is +). */
  velocityY: number;
}

/** True once a pointer move reads as a vertical drag, not a tap or a swipe. */
export function isVerticalDragLock(dx: number, dy: number): boolean {
  const vertical = Math.abs(dy);
  return vertical > SHEET_DRAG_LOCK_PX && vertical > Math.abs(dx) * SHEET_DRAG_DIRECTION_RATIO;
}

/**
 * What releasing a locked drag does. Distance thresholds are strict (the
 * brief's `> 48 px` etc.); a flick past the velocity line triggers on its
 * own, but only while the finger is still moving that way overall, and a
 * horizontally dominant release never triggers.
 */
export function sheetReleaseDecision(input: SheetReleaseInput): SheetReleaseDecision {
  const { mode, dy, dx, velocityY } = input;
  if (Math.abs(dx) > Math.abs(dy)) return 'snap-back';
  const upFlick = dy < 0 && velocityY < -SHEET_VELOCITY_PX_PER_MS;
  const downFlick = dy > 0 && velocityY > SHEET_VELOCITY_PX_PER_MS;
  switch (mode) {
    case 'collapsed':
      return dy < -SHEET_COLLAPSED_PULL_UP_PX || upFlick ? 'pull-up' : 'snap-back';
    case 'expanded':
      return dy > SHEET_EXPANDED_PULL_DOWN_PX || downFlick ? 'pull-down' : 'snap-back';
    default:
      if (dy < -SHEET_PULL_UP_PX || upFlick) return 'pull-up';
      if (dy > SHEET_PULL_DOWN_PX || downFlick) return 'pull-down';
      return 'snap-back';
  }
}

/** Live offset range for a mode, given the measured collapsed offset. */
export function sheetDragBounds(
  mode: SheetDragMode,
  collapsedOffsetPx: number,
): { min: number; max: number } {
  switch (mode) {
    case 'collapsed':
      return { min: 0, max: collapsedOffsetPx };
    case 'expanded':
      return { min: 0, max: SHEET_EXPANDED_DOWN_LIMIT_PX };
    default:
      return { min: -SHEET_NORMAL_UP_LIMIT_PX, max: collapsedOffsetPx };
  }
}

/** Sheet translateY for a drag: follows the finger, rubber-bands past bounds. */
export function dragOffset(
  baseOffsetPx: number,
  dy: number,
  bounds: { min: number; max: number },
): number {
  const raw = baseOffsetPx + dy;
  if (raw < bounds.min) return bounds.min + (raw - bounds.min) * SHEET_RUBBER_FACTOR;
  if (raw > bounds.max) return bounds.max + (raw - bounds.max) * SHEET_RUBBER_FACTOR;
  return raw;
}

export interface PointerSample {
  y: number;
  t: number;
}

/** Recent vertical velocity (px/ms) from the samples inside the last window. */
export function velocityFromSamples(samples: readonly PointerSample[]): number {
  const last = samples[samples.length - 1];
  if (last === undefined) return 0;
  const windowStart = last.t - SHEET_VELOCITY_WINDOW_MS;
  const first = samples.find((sample) => sample.t >= windowStart) ?? last;
  const dt = last.t - first.t;
  return dt > 0 ? (last.y - first.y) / dt : 0;
}

export interface UseSheetDragOptions {
  mode: SheetDragMode;
  onPullUp?: () => void;
  onPullDown?: () => void;
  /**
   * When set, a locked drag's release reports the live offset instead of
   * the pull-up/pull-down decision, so multi-detent sheets (peek / half /
   * full) can snap from the actual resting position + velocity. When
   * undefined, the existing `sheetReleaseDecision` callbacks fire unchanged.
   */
  onRelease?: (info: { currentOffsetY: number; dy: number; dx: number; velocityY: number }) => void;
  /** False under `?parity=1`: no handlers act, no transform, no classes. */
  enabled?: boolean;
  /** Gate evaluated on pointerdown (e.g. scroll container pinned at its top). */
  canStartDrag?: (event: ReactPointerEvent<HTMLElement>) => boolean;
  /** Only downward drags lock (the `map-half` scroll area). */
  downwardOnly?: boolean;
  /** Collapsed translateY override; measured from the sheet by default. */
  collapsedOffsetPx?: number;
  /**
   * Resting translateY (px) when not dragging; also the drag base. When set
   * (including 0), the returned style always carries this transform at rest,
   * so a release transitions straight from the live offset to the rest
   * position with no jump. Undefined keeps the collapsed/undefined behaviour.
   */
  restOffsetPx?: number;
  /** Live drag bounds override; defaults to `sheetDragBounds(mode, …)`. */
  dragBounds?: { readonly min: number; readonly max: number };
  /**
   * Subtract the pointer travel accumulated before the drag locked, so the
   * sheet starts moving from the rest position instead of jumping by the
   * lock distance. Release decisions still use the full travel.
   */
  compensateLockOffset?: boolean;
  /** The caller's sheet element ref, used to measure the collapsed offset. */
  sheetRef?: { current: HTMLElement | null };
  /**
   * The caller's scroll container (`.half-sc`). When set, a non-passive
   * touchmove handoff on it pulls the sheet down once the container is at
   * its top, instead of losing the gesture to native scrolling.
   */
  scrollRef?: { current: HTMLElement | null };
  /** Clock for velocity samples; tests inject a fake one. */
  now?: () => number;
}

export interface UseSheetDragResult {
  /** Spread on the handle / header drag areas. */
  dragProps: {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  };
  /** Sheet transform: live while dragging, the rest/collapsed offset at rest. */
  style: CSSProperties | undefined;
  /** Sheet class suffix (` bm-sheet-drag …`), merged after `sheet`. */
  className: string;
  /** Spread on the sheet element to swallow the click after a real drag. */
  onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => void;
  isDragging: boolean;
  /** Live translateY while dragging; null at rest. */
  offsetY: number | null;
}

interface ActiveDrag {
  pointerId: number;
  startX: number;
  startY: number;
  locked: boolean;
  /** Pointer travel (dy) at the frame the drag locked; 0 until then. */
  lockDy: number;
  samples: PointerSample[];
  /** Element that received pointerdown; capture target for window moves. */
  element: HTMLElement | null;
  /** Removes the window listeners attached on pointerdown. */
  detachWindowListeners: (() => void) | null;
  /** Native event last handled, so one physical event is not handled twice
   * when it reaches both the React handler and the window listener. */
  lastNativeEvent: unknown;
}

/**
 * An in-progress touch on the scroll container. `pullingSheet` flips once
 * the container is at its top and the finger moves down; `pullStartX` and
 * `pullStartY` both reset to that frame's clientX/clientY then, so the
 * sheet glides from its rest offset with no jump even when the gesture
 * began mid-list, and pre-takeover horizontal wobble (e.g. swiping on the
 * picks row) never counts against the release.
 */
interface TouchPullState {
  touchId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  pullingSheet: boolean;
  pullStartX: number;
  pullStartY: number;
  samples: PointerSample[];
}

/** The pointer fields the drag logic needs, from React or window events. */
interface DragPointerInput {
  pointerId: number;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  currentTarget?: EventTarget | null;
  nativeEvent?: unknown;
}

const NOOP = (): void => undefined;

function defaultNow(): number {
  return performance.now();
}

export function useSheetDrag(options: UseSheetDragOptions): UseSheetDragResult {
  const [offsetY, setOffsetY] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [measuredCollapsedOffset, setMeasuredCollapsedOffset] = useState<number | null>(null);

  const optionsRef = useRef(options);
  // Latest options for the stable handlers; synced after commit, never in render.
  useEffect(() => {
    optionsRef.current = options;
  });
  const dragRef = useRef<ActiveDrag | null>(null);
  const touchStateRef = useRef<TouchPullState | null>(null);
  const touchPullingRef = useRef(false);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | undefined>(undefined);
  const collapsedOffsetRef = useRef(
    options.collapsedOffsetPx ?? SHEET_COLLAPSED_FALLBACK_OFFSET_PX,
  );

  const enabled = options.enabled ?? true;
  const collapsedOffset =
    options.collapsedOffsetPx ?? measuredCollapsedOffset ?? SHEET_COLLAPSED_FALLBACK_OFFSET_PX;

  const measureCollapsedOffset = useCallback((from: EventTarget | null): void => {
    let sheet = optionsRef.current.sheetRef?.current ?? null;
    if (from instanceof Element) {
      const closestSheet = from.closest('.sheet');
      if (closestSheet instanceof HTMLElement) sheet = closestSheet;
    }
    if (sheet === null || sheet.offsetHeight <= SHEET_LIP_PX) return;
    const next = sheet.offsetHeight - SHEET_LIP_PX;
    collapsedOffsetRef.current = next;
    setMeasuredCollapsedOffset((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(
    () => () => {
      if (suppressTimerRef.current !== undefined) {
        window.clearTimeout(suppressTimerRef.current);
      }
      const drag = dragRef.current;
      if (drag !== null) {
        drag.detachWindowListeners?.();
        dragRef.current = null;
      }
    },
    [],
  );

  const armClickSuppression = useCallback((): void => {
    suppressClickRef.current = true;
    if (suppressTimerRef.current !== undefined) window.clearTimeout(suppressTimerRef.current);
    // The click follows pointerup immediately; clear in case none arrives.
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 350);
  }, []);

  const endDrag = useCallback(
    (decide: boolean, event: DragPointerInput): void => {
      if (touchPullingRef.current) return;
      const drag = dragRef.current;
      if (drag === null || drag.pointerId !== event.pointerId) return;
      const detachWindowListeners = drag.detachWindowListeners;
      drag.detachWindowListeners = null;
      dragRef.current = null;
      detachWindowListeners?.();
      setIsDragging(false);
      setOffsetY(null);
      const captureElement =
        drag.element ?? (event.currentTarget instanceof Element ? event.currentTarget : null);
      try {
        captureElement?.releasePointerCapture?.(event.pointerId);
      } catch {
        // Pointer already gone (cancelled): nothing to release.
      }
      if (!drag.locked) return;
      const dy = event.clientY - drag.startY;
      const dx = event.clientX - drag.startX;
      if (Math.abs(dy) > SHEET_CLICK_SUPPRESS_PX) armClickSuppression();
      if (!decide) return;
      const now = optionsRef.current.now ?? defaultNow;
      const velocityY = velocityFromSamples([...drag.samples, { y: event.clientY, t: now() }]);
      if (optionsRef.current.onRelease !== undefined) {
        const opts = optionsRef.current;
        const base =
          opts.restOffsetPx !== undefined
            ? opts.restOffsetPx
            : opts.mode === 'collapsed'
              ? collapsedOffsetRef.current
              : 0;
        const bounds = opts.dragBounds ?? sheetDragBounds(opts.mode, collapsedOffsetRef.current);
        const effectiveDy = opts.compensateLockOffset === true ? dy - drag.lockDy : dy;
        const currentOffsetY = dragOffset(base, effectiveDy, bounds);
        optionsRef.current.onRelease({ currentOffsetY, dy, dx, velocityY });
        return;
      }
      const decision = sheetReleaseDecision({
        mode: optionsRef.current.mode,
        dy,
        dx,
        velocityY,
      });
      if (decision === 'pull-up') optionsRef.current.onPullUp?.();
      if (decision === 'pull-down') optionsRef.current.onPullDown?.();
    },
    [armClickSuppression],
  );

  const handlePointerMove = useCallback(
    (event: DragPointerInput): void => {
      if (touchPullingRef.current) return;
      const drag = dragRef.current;
      if (drag === null || drag.pointerId !== event.pointerId) return;
      // The same physical event can reach both the React handler (on the
      // element) and the window listener; handle it only once.
      const nativeEvent: unknown = event.nativeEvent ?? event;
      if (drag.lastNativeEvent !== null && drag.lastNativeEvent === nativeEvent) return;
      drag.lastNativeEvent = nativeEvent;
      const opts = optionsRef.current;
      if (!(opts.enabled ?? true)) return;
      const now = opts.now ?? defaultNow;
      drag.samples.push({ y: event.clientY, t: now() });
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.locked) {
        if (opts.downwardOnly === true && dy <= 0) return;
        if (!isVerticalDragLock(dx, dy)) return;
        drag.locked = true;
        drag.lockDy = dy;
        measureCollapsedOffset(drag.element ?? event.target);
        collapsedOffsetRef.current = opts.collapsedOffsetPx ?? collapsedOffsetRef.current;
        setIsDragging(true);
        // Capture only now: capturing on pointerdown would retarget the
        // click of a plain tap away from the button under the finger.
        const captureElement =
          drag.element ?? (event.currentTarget instanceof Element ? event.currentTarget : null);
        try {
          captureElement?.setPointerCapture?.(event.pointerId);
        } catch {
          // Inactive pointer: moves simply stop reaching this element.
        }
      }
      const base =
        opts.restOffsetPx !== undefined
          ? opts.restOffsetPx
          : opts.mode === 'collapsed'
            ? collapsedOffsetRef.current
            : 0;
      const bounds = opts.dragBounds ?? sheetDragBounds(opts.mode, collapsedOffsetRef.current);
      const effectiveDy = opts.compensateLockOffset === true ? dy - drag.lockDy : dy;
      setOffsetY(dragOffset(base, effectiveDy, bounds));
    },
    [measureCollapsedOffset],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      const opts = optionsRef.current;
      if (!(opts.enabled ?? true)) return;
      if (event.button !== undefined && event.button > 0) return;
      if (touchPullingRef.current) return;
      if (dragRef.current !== null) return;
      if (opts.canStartDrag !== undefined && !opts.canStartDrag(event)) return;
      const now = opts.now ?? defaultNow;
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        locked: false,
        lockDy: 0,
        samples: [{ y: event.clientY, t: now() }],
        element: event.currentTarget,
        detachWindowListeners: null,
        lastNativeEvent: null,
      };
      // Track on window from the first move: a fast swipe can leave the
      // slim handle (before any capture) on its very first move, so the
      // element handlers alone would never see that move. The dragProps
      // handlers stay for captured/targeted moves; the native-event guard
      // in handlePointerMove and the cleared dragRef in endDrag keep one
      // physical event from being handled twice.
      if (typeof window !== 'undefined') {
        const onWindowPointerMove = (windowEvent: PointerEvent): void => {
          handlePointerMove(windowEvent);
        };
        const onWindowPointerUp = (windowEvent: PointerEvent): void => {
          endDrag(true, windowEvent);
        };
        const onWindowPointerCancel = (windowEvent: PointerEvent): void => {
          endDrag(false, windowEvent);
        };
        window.addEventListener('pointermove', onWindowPointerMove);
        window.addEventListener('pointerup', onWindowPointerUp);
        window.addEventListener('pointercancel', onWindowPointerCancel);
        dragRef.current.detachWindowListeners = (): void => {
          window.removeEventListener('pointermove', onWindowPointerMove);
          window.removeEventListener('pointerup', onWindowPointerUp);
          window.removeEventListener('pointercancel', onWindowPointerCancel);
        };
      }
    },
    [endDrag, handlePointerMove],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      handlePointerMove(event);
    },
    [handlePointerMove],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      endDrag(true, event);
    },
    [endDrag],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      endDrag(false, event);
    },
    [endDrag],
  );

  const onClickCapture = useCallback(
    (event: { preventDefault: () => void; stopPropagation: () => void }): void => {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      if (suppressTimerRef.current !== undefined) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = undefined;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    [],
  );

  // Touch handoff on the scroll container: in `full` mode the container
  // has `overflow-y: auto; touch-action: pan-y`, so a downward swipe at its
  // top is claimed by native scrolling and the pointer drag is cancelled.
  // A non-passive touchmove listener takes the gesture over at the top
  // instead: it prevents the native scroll (and pull-to-refresh) and drives
  // the same offset/samples state the pointer path uses.
  useEffect(() => {
    if (!enabled) {
      touchStateRef.current = null;
      touchPullingRef.current = false;
      return undefined;
    }
    const scroller = options.scrollRef?.current ?? null;
    if (scroller === null) return undefined;

    type TouchLike = { identifier: number; clientX: number; clientY: number };
    const touchesOf = (event: TouchEvent): TouchLike[] => {
      const list =
        event.changedTouches !== null &&
        event.changedTouches !== undefined &&
        event.changedTouches.length > 0
          ? event.changedTouches
          : event.touches;
      if (list === null || list === undefined) return [];
      const found: TouchLike[] = [];
      for (let index = 0; index < list.length; index += 1) {
        const touch = list[index];
        if (touch !== undefined) found.push(touch);
      }
      return found;
    };
    const baseAndBounds = (opts: UseSheetDragOptions) => ({
      base:
        opts.restOffsetPx !== undefined
          ? opts.restOffsetPx
          : opts.mode === 'collapsed'
            ? collapsedOffsetRef.current
            : 0,
      bounds: opts.dragBounds ?? sheetDragBounds(opts.mode, collapsedOffsetRef.current),
    });

    const onTouchStart = (event: TouchEvent): void => {
      if (touchStateRef.current !== null) return;
      const opts = optionsRef.current;
      if (!(opts.enabled ?? true)) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      const touch = touchesOf(event)[0];
      if (touch === undefined) return;
      const now = opts.now ?? defaultNow;
      touchStateRef.current = {
        touchId: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        pullingSheet: false,
        pullStartX: touch.clientX,
        pullStartY: touch.clientY,
        samples: [{ y: touch.clientY, t: now() }],
      };
      touchPullingRef.current = false;
    };

    const onTouchMove = (event: TouchEvent): void => {
      const state = touchStateRef.current;
      if (state === null) return;
      const opts = optionsRef.current;
      if (!(opts.enabled ?? true)) return;
      const touch = touchesOf(event).find((entry) => entry.identifier === state.touchId);
      if (touch === undefined) return;
      const now = opts.now ?? defaultNow;
      if (!state.pullingSheet) {
        const dy = touch.clientY - state.startY;
        const dx = touch.clientX - state.startX;
        const incDy = touch.clientY - state.lastY;
        const incDx = touch.clientX - state.lastX;
        const downTotal = dy > 0 && Math.abs(dy) >= Math.abs(dx);
        const downStep = incDy > 0 && Math.abs(incDy) >= Math.abs(incDx);
        if (scroller.scrollTop > 1 || (!downTotal && !downStep)) {
          state.lastX = touch.clientX;
          state.lastY = touch.clientY;
          return;
        }
        // Take over: reset the pull origin to this frame so the sheet
        // glides from its rest offset with no jump, and clear any pointer
        // drag cleanly (no release decision) so the two never fight.
        state.pullingSheet = true;
        touchPullingRef.current = true;
        state.pullStartX = touch.clientX;
        state.pullStartY = touch.clientY;
        state.samples = [{ y: touch.clientY, t: now() }];
        const drag = dragRef.current;
        if (drag !== null) {
          const detach = drag.detachWindowListeners;
          drag.detachWindowListeners = null;
          dragRef.current = null;
          detach?.();
        }
        measureCollapsedOffset(scroller);
        collapsedOffsetRef.current = opts.collapsedOffsetPx ?? collapsedOffsetRef.current;
        setIsDragging(true);
      }
      event.preventDefault();
      state.samples.push({ y: touch.clientY, t: now() });
      const { base, bounds } = baseAndBounds(opts);
      setOffsetY(dragOffset(base, touch.clientY - state.pullStartY, bounds));
      state.lastX = touch.clientX;
      state.lastY = touch.clientY;
    };

    const finishTouch =
      (cancelled: boolean) =>
      (event: TouchEvent): void => {
        const state = touchStateRef.current;
        if (state === null) return;
        const touch = touchesOf(event).find((entry) => entry.identifier === state.touchId);
        if (touch === undefined && (event.changedTouches?.length ?? 0) > 0) return;
        const endX = touch?.clientX ?? state.lastX;
        const endY = touch?.clientY ?? state.lastY;
        const wasPulling = state.pullingSheet;
        const { pullStartX, pullStartY, samples } = state;
        touchStateRef.current = null;
        touchPullingRef.current = false;
        if (!wasPulling) return;
        const opts = optionsRef.current;
        const dy = endY - pullStartY;
        // The pull already locked as a vertical downward drag at takeover,
        // so slight sideways thumb drift after that point must never read
        // as a horizontal swipe and snap the sheet back on release.
        const dx = dy > 0 ? 0 : endX - pullStartX;
        if (Math.abs(dy) > SHEET_CLICK_SUPPRESS_PX) armClickSuppression();
        setIsDragging(false);
        setOffsetY(null);
        if (cancelled) return;
        const now = opts.now ?? defaultNow;
        const velocityY = velocityFromSamples([...samples, { y: endY, t: now() }]);
        if (opts.onRelease !== undefined) {
          const { base, bounds } = baseAndBounds(opts);
          opts.onRelease({ currentOffsetY: dragOffset(base, dy, bounds), dy, dx, velocityY });
          return;
        }
        const decision = sheetReleaseDecision({ mode: opts.mode, dy, dx, velocityY });
        if (decision === 'pull-up') opts.onPullUp?.();
        if (decision === 'pull-down') opts.onPullDown?.();
      };
    const onTouchEnd = finishTouch(false);
    const onTouchCancel = finishTouch(true);

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchCancel);
    };
  });

  const restOffsetPx = options.restOffsetPx;
  return useMemo<UseSheetDragResult>(() => {
    const style: CSSProperties | undefined = !enabled
      ? undefined
      : offsetY !== null
        ? { transform: `translateY(${offsetY}px)` }
        : restOffsetPx !== undefined
          ? { transform: `translateY(${restOffsetPx}px)` }
          : options.mode === 'collapsed'
            ? { transform: `translateY(${collapsedOffset}px)` }
            : undefined;
    return {
      dragProps: enabled
        ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel }
        : { onPointerDown: NOOP, onPointerMove: NOOP, onPointerUp: NOOP, onPointerCancel: NOOP },
      style,
      className: enabled
        ? ` bm-sheet-drag${isDragging ? ' bm-sheet-dragging' : ''}${
            options.mode === 'collapsed' ? ' bm-sheet-collapsed' : ''
          }`
        : '',
      onClickCapture,
      isDragging,
      offsetY,
    };
  }, [
    enabled,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onClickCapture,
    isDragging,
    offsetY,
    options.mode,
    collapsedOffset,
    restOffsetPx,
  ]);
}
