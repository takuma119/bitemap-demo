/**
 * Desktop pitch gesture for browse maps, Google Maps style: hold the right
 * mouse button (or Ctrl+left) and drag up/down. Dragging up increases pitch
 * toward 3D; dragging down decreases it toward 2D. Touch pitch is handled
 * natively by MapLibre (`touchPitch`); rotation stays off.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Pitch change in degrees per vertical pixel of drag. */
export const DESKTOP_PITCH_DEG_PER_PX = 0.5;

/** Movement in pixels before a drag counts as a pitch gesture. */
const PITCH_DRAG_THRESHOLD_PX = 2;

/** Pitch ceiling when the map reports no `getMaxPitch`. */
const FALLBACK_MAX_PITCH = 60;

export interface DesktopPitchGestureOptions {
  /** Checked on mousedown: return false to ignore the gesture entirely. */
  enabled: () => boolean;
  /** Fired once per drag, after the threshold movement is crossed. */
  onPitchStart?: () => void;
  /** Fired on release, when the drag crossed the threshold. */
  onPitchEnd?: () => void;
}

function resolveContainer(map: MapLibreMap): HTMLElement {
  const canvas =
    typeof map.getCanvasContainer === 'function' ? map.getCanvasContainer() : undefined;
  return canvas ?? map.getContainer();
}

/**
 * Attaches right-drag / Ctrl+left-drag pitch handling to `map`. Returns a
 * cleanup function that removes every listener it added.
 */
export function attachDesktopPitchGesture(
  map: MapLibreMap,
  opts: DesktopPitchGestureOptions,
): () => void {
  const container = resolveContainer(map);

  let active = false;
  let startY = 0;
  let lastY = 0;
  let moved = false;
  let isRight = false;
  let suppressContextMenu = false;
  let suppressTimer: ReturnType<typeof setTimeout> | null = null;

  const clearSuppressTimer = (): void => {
    if (suppressTimer !== null) {
      clearTimeout(suppressTimer);
      suppressTimer = null;
    }
  };

  const onMouseDown = (e: MouseEvent): void => {
    if (active) return;
    if (!opts.enabled()) return;
    if (!(e.button === 2 || (e.button === 0 && e.ctrlKey))) return;
    e.preventDefault();
    active = true;
    startY = e.clientY;
    lastY = e.clientY;
    moved = false;
    isRight = e.button === 2;
  };

  const onMouseMove = (e: MouseEvent): void => {
    if (!active) return;
    const dy = e.clientY - lastY;
    lastY = e.clientY;
    if (!moved && Math.abs(e.clientY - startY) >= PITCH_DRAG_THRESHOLD_PX) {
      moved = true;
      opts.onPitchStart?.();
    }
    const maxPitch = typeof map.getMaxPitch === 'function' ? map.getMaxPitch() : FALLBACK_MAX_PITCH;
    const nextPitch = Math.max(
      0,
      Math.min(maxPitch, map.getPitch() - dy * DESKTOP_PITCH_DEG_PER_PX),
    );
    map.setPitch(nextPitch);
  };

  const armContextMenuSuppression = (): void => {
    clearSuppressTimer();
    suppressContextMenu = true;
    // The contextmenu usually fires right after mouseup; if it never comes,
    // drop the flag on the next tick so a later genuine right-click is not
    // swallowed.
    suppressTimer = setTimeout(() => {
      suppressTimer = null;
      suppressContextMenu = false;
    }, 0);
  };

  const endDrag = (): void => {
    if (!active) return;
    active = false;
    const wasMoved = moved;
    const wasRight = isRight;
    moved = false;
    isRight = false;
    if (wasMoved) opts.onPitchEnd?.();
    if (wasRight && wasMoved) armContextMenuSuppression();
  };

  const onContextMenu = (e: MouseEvent): void => {
    if (suppressContextMenu || (active && isRight && moved)) {
      e.preventDefault();
      suppressContextMenu = false;
      clearSuppressTimer();
    }
  };

  container.addEventListener('mousedown', onMouseDown);
  container.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('blur', endDrag);

  return () => {
    container.removeEventListener('mousedown', onMouseDown);
    container.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', endDrag);
    window.removeEventListener('blur', endDrag);
    clearSuppressTimer();
    suppressContextMenu = false;
    active = false;
    moved = false;
    isRight = false;
  };
}
