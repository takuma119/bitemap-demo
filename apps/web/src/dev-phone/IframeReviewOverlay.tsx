/**
 * Interactive review overlay rendered inside the dev-phone screen (aligned
 * 1:1 with the 402×874 iframe, scaling with the phone frame). In `use` mode
 * it is click-through except for pin badges; in `edit` mode it captures the
 * pointer, identifies the element under it via `elementsFromPoint` (logical
 * coords = client offset divided by the current Fit/100% scale), and offers
 * drag move/resize with an 8px Shift snap; in `pin` mode a click drops a
 * numbered category pin with an inline popover. Current-route edits/deletes
 * are previewed in the iframe DOM and cleaned up on exit/unmount.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactElement, RefObject } from 'react';

import {
  applyDeletePreview,
  applyEditPreview,
  clearAllPreviews,
  findElementByIdentity,
  getViewportRect,
  inspectElement,
  promoteSemanticTarget,
  snapValue,
} from './elementInspector';
import type {
  DeleteMark,
  ElementIdentity,
  LayoutEdit,
  PinCategory,
  Rect,
  ReviewMode,
  ReviewPin,
  ReviewSelection,
  ReviewTheme,
} from './reviewTypes';

export interface IframeReviewOverlayProps {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** Current phone scale (Fit or 1); converts client coords to logical. */
  scale: number;
  reviewActive: boolean;
  mode: ReviewMode;
  onModeChange: (mode: ReviewMode) => void;
  routePath: string;
  theme: ReviewTheme;
  edits: LayoutEdit[];
  deletes: DeleteMark[];
  pins: ReviewPin[];
  selected: ReviewSelection;
  onSelect: (selection: ReviewSelection) => void;
  onAddEdit: (edit: LayoutEdit) => void;
  onUpdateEdit: (edit: LayoutEdit) => void;
  onRemoveEdit: (id: string) => void;
  onAddDelete: (del: DeleteMark) => void;
  onRemoveDelete: (id: string) => void;
  onAddPin: (pin: ReviewPin) => void;
  onUpdatePin: (pin: ReviewPin) => void;
  onRemovePin: (id: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const PIN_CATEGORIES: PinCategory[] = ['change', 'remove', 'keep', 'note'];
const SCREEN_W = 402;
const SCREEN_H = 874;

interface SelectionState {
  el: Element;
  identity: ElementIdentity;
  base: Rect;
  editId: string | null;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

interface HoverState {
  identity: ElementIdentity;
  rect: Rect;
}

interface Deltas {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

interface DragState extends Deltas {
  kind: 'move' | 'resize';
  handle: HandleDir | null;
  startX: number;
  startY: number;
  startDx: number;
  startDy: number;
  startDw: number;
  startDh: number;
  base: Rect;
  identity: ElementIdentity;
  editId: string | null;
  route: string;
  theme: ReviewTheme;
  moved: boolean;
  cleanup: () => void;
}

let idCounter = 0;

/** Dev-only unique id (crypto UUID when available). */
function newId(prefix: string): string {
  idCounter += 1;
  const cryptoObj = globalThis.crypto;
  if (cryptoObj !== undefined && typeof cryptoObj.randomUUID === 'function') {
    return `${prefix}-${cryptoObj.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${idCounter}`;
}

function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

function signed(value: number): string {
  return value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`;
}

/** Effective rect of a selection: base shifted/resized by its deltas. */
function effectiveRect(sel: SelectionState): Rect {
  return {
    x: round1(sel.base.x + sel.dx),
    y: round1(sel.base.y + sel.dy),
    width: round1(Math.max(0, sel.base.width + sel.dw)),
    height: round1(Math.max(0, sel.base.height + sel.dh)),
  };
}

/** Builds the LayoutEdit record for a selection/drag snapshot. */
function buildEdit(args: {
  id: string;
  route: string;
  theme: ReviewTheme;
  identity: ElementIdentity;
  base: Rect;
  deltas: Deltas;
}): LayoutEdit {
  const { dx, dy, dw, dh } = args.deltas;
  return {
    id: args.id,
    route: args.route,
    theme: args.theme,
    target: args.identity,
    before: args.base,
    after: {
      x: round1(args.base.x + dx),
      y: round1(args.base.y + dy),
      width: round1(Math.max(0, args.base.width + dw)),
      height: round1(Math.max(0, args.base.height + dh)),
    },
    dx: round1(dx),
    dy: round1(dy),
    dw: round1(dw),
    dh: round1(dh),
  };
}

/** Hover label: `<ComponentName> .bm-card · 340×96`. */
function hoverLabel(identity: ElementIdentity, rect: Rect): string {
  const name = identity.componentName ?? identity.tagName;
  const bmClass = identity.classes.find((cls) => cls.startsWith('bm-'));
  const hook = bmClass !== undefined ? ` .${bmClass}` : '';
  return `${name}${hook} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
}

export function IframeReviewOverlay(props: IframeReviewOverlayProps): ReactElement | null {
  const {
    iframeRef,
    scale,
    reviewActive,
    mode,
    onModeChange,
    routePath,
    theme,
    edits,
    deletes,
    pins,
    selected,
    onSelect,
    onAddEdit,
    onUpdateEdit,
    onRemoveEdit,
    onAddDelete,
    onRemoveDelete,
    onAddPin,
    onUpdatePin,
    onRemovePin,
    onUndo,
    onRedo,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const selectionRef = useRef<SelectionState | null>(null);

  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [popoverPinId, setPopoverPinId] = useState<string | null>(null);
  const [popoverComment, setPopoverComment] = useState('');
  const [docNonce, setDocNonce] = useState(0);
  // Previous-prop trackers for render-phase adjustments (see below).
  const [prevRoutePath, setPrevRoutePath] = useState(routePath);
  const [prevMode, setPrevMode] = useState(mode);
  const [prevSelectedKey, setPrevSelectedKey] = useState('');
  const [prevPopoverId, setPrevPopoverId] = useState<string | null>(null);

  useEffect(() => {
    selectionRef.current = selection;
  });

  /** Same-origin iframe document, or null while cross-origin/navigating. */
  const getDoc = useCallback((): Document | null => {
    try {
      return iframeRef.current?.contentDocument ?? null;
    } catch {
      return null;
    }
  }, [iframeRef]);

  /** Client coords → logical 402×874 coords (divide by the phone scale). */
  const toLogical = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect === undefined) return null;
      const divisor = scale > 0 ? scale : 1;
      return {
        x: (clientX - rect.left) / divisor,
        y: (clientY - rect.top) / divisor,
      };
    },
    [scale],
  );

  /** Topmost iframe element at logical coords (skips the <html> root). */
  const elementAt = useCallback(
    (x: number, y: number): Element | null => {
      const doc = getDoc();
      if (doc === null || typeof doc.elementsFromPoint !== 'function') return null;
      const stack = doc.elementsFromPoint(x, y);
      for (const candidate of stack) {
        if (candidate !== doc.documentElement) return candidate;
      }
      return doc.body;
    },
    [getDoc],
  );

  /** Selects an element, loading its existing edit on this route if any. */
  const selectElement = useCallback(
    (rawEl: Element, promote: boolean): SelectionState | null => {
      const doc = getDoc();
      if (doc === null) return null;
      const targetEl = promote ? promoteSemanticTarget(rawEl, doc) : rawEl;
      const identity = inspectElement(targetEl);
      const existing = edits.find(
        (edit) => edit.route === routePath && edit.target.selector === identity.selector,
      );
      const next: SelectionState =
        existing !== undefined
          ? {
              el: targetEl,
              identity,
              base: existing.before,
              editId: existing.id,
              dx: existing.dx,
              dy: existing.dy,
              dw: existing.dw,
              dh: existing.dh,
            }
          : {
              el: targetEl,
              identity,
              base: getViewportRect(targetEl),
              editId: null,
              dx: 0,
              dy: 0,
              dw: 0,
              dh: 0,
            };
      setSelection(next);
      if (existing !== undefined) onSelect({ kind: 'edit', id: existing.id });
      else onSelect(null);
      return next;
    },
    [getDoc, edits, routePath, onSelect],
  );

  /** Toggles the delete mark for the current selection. */
  const toggleDeleteForSelection = useCallback((): void => {
    const sel = selectionRef.current;
    if (sel === null) return;
    const existing = deletes.find(
      (del) => del.route === routePath && del.target.selector === sel.identity.selector,
    );
    if (existing !== undefined) {
      onRemoveDelete(existing.id);
      if (selected?.kind === 'delete' && selected.id === existing.id) onSelect(null);
      return;
    }
    const id = newId('delete');
    const del: DeleteMark = {
      id,
      route: routePath,
      theme,
      target: sel.identity,
      rect: effectiveRect(sel),
    };
    onAddDelete(del);
    onSelect({ kind: 'delete', id });
  }, [deletes, routePath, theme, selected, onAddDelete, onRemoveDelete, onSelect]);

  /** Removes the selection's edit (mini-bar Reset / drawer parity). */
  const resetSelectionEdit = useCallback((): void => {
    const sel = selectionRef.current;
    if (sel === null) return;
    if (sel.editId !== null) onRemoveEdit(sel.editId);
    setSelection({ ...sel, editId: null, dx: 0, dy: 0, dw: 0, dh: 0 });
    if (selected?.kind === 'edit') onSelect(null);
  }, [selected, onRemoveEdit, onSelect]);

  /** Starts a move/resize drag; commits exactly once on pointer-up. */
  const startDrag = useCallback(
    (
      kind: 'move' | 'resize',
      handle: HandleDir | null,
      startPoint: { x: number; y: number },
      sel: SelectionState,
    ): void => {
      const drag: DragState = {
        kind,
        handle,
        startX: startPoint.x,
        startY: startPoint.y,
        startDx: sel.dx,
        startDy: sel.dy,
        startDw: sel.dw,
        startDh: sel.dh,
        dx: sel.dx,
        dy: sel.dy,
        dw: sel.dw,
        dh: sel.dh,
        base: sel.base,
        identity: sel.identity,
        editId: sel.editId,
        route: routePath,
        theme,
        moved: false,
        cleanup: () => undefined,
      };
      const onMove = (event: PointerEvent): void => {
        const point = toLogical(event.clientX, event.clientY);
        if (point === null) return;
        let ddx = point.x - drag.startX;
        let ddy = point.y - drag.startY;
        if (event.shiftKey) {
          ddx = snapValue(ddx);
          ddy = snapValue(ddy);
        }
        let dx = drag.startDx;
        let dy = drag.startDy;
        let dw = drag.startDw;
        let dh = drag.startDh;
        if (drag.kind === 'move') {
          dx += ddx;
          dy += ddy;
        } else if (drag.handle !== null) {
          if (drag.handle.includes('e')) dw += ddx;
          if (drag.handle.includes('w')) {
            dw -= ddx;
            dx += ddx;
          }
          if (drag.handle.includes('s')) dh += ddy;
          if (drag.handle.includes('n')) {
            dh -= ddy;
            dy += ddy;
          }
        }
        dw = Math.max(8 - drag.base.width, dw);
        dh = Math.max(8 - drag.base.height, dh);
        const next: Deltas = { dx: round1(dx), dy: round1(dy), dw: round1(dw), dh: round1(dh) };
        if (
          next.dx !== drag.dx ||
          next.dy !== drag.dy ||
          next.dw !== drag.dw ||
          next.dh !== drag.dh
        ) {
          drag.moved = true;
        }
        drag.dx = next.dx;
        drag.dy = next.dy;
        drag.dw = next.dw;
        drag.dh = next.dh;
        setSelection((prev) =>
          prev !== null && prev.identity.selector === drag.identity.selector
            ? { ...prev, ...next }
            : prev,
        );
        const doc = getDoc();
        if (doc !== null) {
          applyEditPreview(
            doc,
            buildEdit({
              id: drag.editId ?? 'bm-rev-drag',
              route: drag.route,
              theme: drag.theme,
              identity: drag.identity,
              base: drag.base,
              deltas: next,
            }),
          );
        }
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        dragRef.current = null;
        if (!drag.moved) return;
        const current = selectionRef.current;
        if (current === null) return;
        const deltas: Deltas = { dx: current.dx, dy: current.dy, dw: current.dw, dh: current.dh };
        const edit = buildEdit({
          id: current.editId ?? newId('edit'),
          route: drag.route,
          theme: drag.theme,
          identity: current.identity,
          base: current.base,
          deltas,
        });
        if (current.editId !== null) onUpdateEdit(edit);
        else onAddEdit(edit);
        setSelection({ ...current, editId: edit.id });
        onSelect({ kind: 'edit', id: edit.id });
      };
      drag.cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      dragRef.current = drag;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [toLogical, getDoc, routePath, theme, onAddEdit, onUpdateEdit, onSelect],
  );

  /** Drops a new pin at logical coords (pin mode) and opens its popover. */
  const dropPinAt = useCallback(
    (point: { x: number; y: number }): void => {
      const doc = getDoc();
      const hit = elementAt(point.x, point.y);
      const identity =
        doc !== null && hit !== null ? inspectElement(promoteSemanticTarget(hit, doc)) : null;
      const nextNumber = pins.reduce((max, pin) => Math.max(max, pin.number), 0) + 1;
      const pin: ReviewPin = {
        id: newId('pin'),
        number: nextNumber,
        route: routePath,
        theme,
        x: round1(point.x),
        y: round1(point.y),
        category: 'change',
        comment: '',
        target: identity,
      };
      onAddPin(pin);
      onSelect({ kind: 'pin', id: pin.id });
      setPopoverComment('');
      setPopoverPinId(pin.id);
    },
    [getDoc, elementAt, pins, routePath, theme, onAddPin, onSelect],
  );

  /** Capture-layer hover (edit/pin): outline the promoted target. */
  const onCapturePointerMove = (event: ReactPointerEvent): void => {
    if (dragRef.current !== null) return;
    const point = toLogical(event.clientX, event.clientY);
    if (point === null) return;
    if (selection !== null && mode === 'edit') {
      const eff = effectiveRect(selection);
      if (
        point.x >= eff.x - 2 &&
        point.x <= eff.x + eff.width + 2 &&
        point.y >= eff.y - 2 &&
        point.y <= eff.y + eff.height + 2
      ) {
        setHover(null);
        return;
      }
    }
    const doc = getDoc();
    const hit = elementAt(point.x, point.y);
    if (doc === null || hit === null) {
      setHover(null);
      return;
    }
    const promoted = promoteSemanticTarget(hit, doc);
    setHover({ identity: inspectElement(promoted), rect: getViewportRect(promoted) });
  };

  /** Capture-layer press: pin drop (pin mode) or select + move-drag (edit). */
  const onCapturePointerDown = (event: ReactPointerEvent): void => {
    if (event.button !== 0) return;
    const point = toLogical(event.clientX, event.clientY);
    if (point === null) return;
    if (mode === 'pin') {
      dropPinAt(point);
      return;
    }
    if (mode !== 'edit') return;
    let sel = selection;
    const eff = sel !== null ? effectiveRect(sel) : null;
    const inside =
      eff !== null &&
      point.x >= eff.x - 2 &&
      point.x <= eff.x + eff.width + 2 &&
      point.y >= eff.y - 2 &&
      point.y <= eff.y + eff.height + 2;
    if (!inside) {
      const hit = elementAt(point.x, point.y);
      if (hit === null) return;
      sel = selectElement(hit, true);
    }
    if (sel === null) return;
    startDrag('move', null, point, sel);
  };

  /** Resize-handle press: starts a resize drag with that handle direction. */
  const onHandlePointerDown =
    (handle: HandleDir) =>
    (event: ReactPointerEvent): void => {
      event.stopPropagation();
      if (event.button !== 0 || selection === null) return;
      const point = toLogical(event.clientX, event.clientY);
      if (point === null) return;
      startDrag('resize', handle, point, selection);
    };

  /** Selects the parent (ArrowUp) or first child element (ArrowDown). */
  const selectRelative = useCallback(
    (direction: 'parent' | 'child'): void => {
      const sel = selectionRef.current;
      if (sel === null) return;
      const target = direction === 'parent' ? sel.el.parentElement : sel.el.firstElementChild;
      if (target !== null) selectElement(target, false);
    },
    [selectElement],
  );

  const popoverPin =
    popoverPinId !== null ? (pins.find((p) => p.id === popoverPinId) ?? null) : null;

  const commitPopoverComment = useCallback((): void => {
    if (popoverPin === null) return;
    if (popoverComment !== popoverPin.comment) {
      onUpdatePin({ ...popoverPin, comment: popoverComment });
    }
  }, [popoverPin, popoverComment, onUpdatePin]);

  const closePopover = useCallback((): void => {
    commitPopoverComment();
    setPopoverPinId(null);
  }, [commitPopoverComment]);

  // Iframe reload/navigate: bump the nonce so previews re-apply to the new doc.
  useEffect(() => {
    const frame = iframeRef.current;
    if (frame === null) return undefined;
    const onLoad = (): void => setDocNonce((n) => n + 1);
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, [iframeRef]);

  // Re-apply current-route previews whenever the draft/route/doc changes;
  // clear everything when review turns off. A delayed second pass covers
  // SPA renders that settle after the route state updates.
  useEffect(() => {
    const applyAll = (): void => {
      const doc = getDoc();
      if (doc === null) return;
      clearAllPreviews(doc);
      if (!reviewActive) return;
      for (const edit of edits) {
        if (edit.route === routePath) applyEditPreview(doc, edit);
      }
      for (const del of deletes) {
        if (del.route === routePath) applyDeletePreview(doc, del);
      }
    };
    applyAll();
    const timer = window.setTimeout(applyAll, 120);
    return () => window.clearTimeout(timer);
  }, [reviewActive, routePath, edits, deletes, docNonce, getDoc]);

  // Render-phase adjustments for prop changes (documented React pattern):
  // route changes drop stale selection/hover/popover, mode changes drop
  // hover/popover, a newly selected pin opens its popover, and the popover
  // textarea reseeds only when its target changes (not per keystroke).
  if (prevRoutePath !== routePath) {
    setPrevRoutePath(routePath);
    setSelection(null);
    setHover(null);
    setPopoverPinId(null);
  }
  if (prevMode !== mode) {
    setPrevMode(mode);
    setHover(null);
    if (mode !== 'pin') setPopoverPinId(null);
    else if (selected?.kind === 'pin') setPopoverPinId(selected.id);
  }
  const selectedKey = selected !== null ? `${selected.kind}:${selected.id}` : '';
  if (selectedKey !== prevSelectedKey) {
    setPrevSelectedKey(selectedKey);
    if (selected?.kind === 'pin' && mode === 'pin') setPopoverPinId(selected.id);
  }
  if (popoverPinId !== prevPopoverId) {
    setPrevPopoverId(popoverPinId);
    setPopoverComment(popoverPin?.comment ?? '');
  }

  // Drawer-driven selection for edits/deletes resolves against the iframe
  // DOM, which settles after paint/route render: resolve in rAF with one
  // delayed retry (mirrors the preview effect's second pass).
  useEffect(() => {
    if (selected === null || selected.kind === 'pin') return undefined;
    let cancelled = false;
    let found = false;
    const resolveSelection = (): void => {
      if (cancelled || found) return;
      const doc = getDoc();
      if (doc === null) return;
      if (selected.kind === 'edit') {
        const edit = edits.find((e) => e.id === selected.id);
        if (edit === undefined || edit.route !== routePath) return;
        const targetEl = findElementByIdentity(doc, edit.target);
        if (targetEl === null) return;
        found = true;
        setSelection({
          el: targetEl,
          identity: edit.target,
          base: edit.before,
          editId: edit.id,
          dx: edit.dx,
          dy: edit.dy,
          dw: edit.dw,
          dh: edit.dh,
        });
        return;
      }
      const del = deletes.find((d) => d.id === selected.id);
      if (del === undefined || del.route !== routePath) return;
      const targetEl = findElementByIdentity(doc, del.target);
      if (targetEl === null) return;
      found = true;
      setSelection({
        el: targetEl,
        identity: del.target,
        base: del.rect,
        editId: null,
        dx: 0,
        dy: 0,
        dw: 0,
        dh: 0,
      });
    };
    const raf = window.requestAnimationFrame(resolveSelection);
    const retry = window.setTimeout(resolveSelection, 120);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(retry);
    };
  }, [selected, edits, deletes, routePath, docNonce, getDoc]);

  // Keyboard shortcuts (window-level while active; ignored while typing).
  useEffect(() => {
    if (!reviewActive) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      const active = document.activeElement;
      if (active !== null) {
        const tag = active.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          (active as HTMLElement).isContentEditable
        ) {
          return;
        }
      }
      const key = event.key;
      if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'y') {
        event.preventDefault();
        onRedo();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (key === 'u' || key === 'U') onModeChange('use');
      else if (key === 'e' || key === 'E') onModeChange('edit');
      else if (key === 'p' || key === 'P') onModeChange('pin');
      else if (key === 'Delete' || key === 'Backspace') {
        if (selectionRef.current !== null) {
          event.preventDefault();
          toggleDeleteForSelection();
        }
      } else if (key === 'ArrowUp') {
        if (selectionRef.current !== null) {
          event.preventDefault();
          selectRelative('parent');
        }
      } else if (key === 'ArrowDown') {
        if (selectionRef.current !== null) {
          event.preventDefault();
          selectRelative('child');
        }
      } else if (key === 'Escape') {
        if (popoverPinId !== null) setPopoverPinId(null);
        else {
          setSelection(null);
          setHover(null);
          onSelect(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    reviewActive,
    popoverPinId,
    onModeChange,
    onUndo,
    onRedo,
    onSelect,
    toggleDeleteForSelection,
    selectRelative,
  ]);

  // Unmount/leave: remove drag listeners and restore iframe inline styles.
  useEffect(() => {
    return () => {
      dragRef.current?.cleanup();
      dragRef.current = null;
      const doc = getDoc();
      if (doc !== null) clearAllPreviews(doc);
    };
  }, [getDoc]);

  if (!reviewActive) return null;

  const routeEdits = edits.filter((edit) => edit.route === routePath);
  const routeDeletes = deletes.filter((del) => del.route === routePath);
  const routePins = pins.filter((pin) => pin.route === routePath);
  const selEff = selection !== null ? effectiveRect(selection) : null;
  const selDeleted =
    selection !== null &&
    deletes.some(
      (del) => del.route === routePath && del.target.selector === selection.identity.selector,
    );
  const hudText =
    selection !== null
      ? selection.dw !== 0 || selection.dh !== 0
        ? `dx:${signed(selection.dx)} dy:${signed(selection.dy)} · w:${Math.round(selEff?.width ?? 0)} h:${Math.round(selEff?.height ?? 0)}`
        : `dx:${signed(selection.dx)} dy:${signed(selection.dy)}`
      : '';
  const actionsTop =
    selEff !== null
      ? selEff.y + selEff.height + 40 <= SCREEN_H
        ? selEff.y + selEff.height + 8
        : Math.max(8, selEff.y - 44)
      : 8;
  const actionsLeft = selEff !== null ? Math.min(Math.max(8, selEff.x), SCREEN_W - 268) : 8;
  const popLeft =
    popoverPin !== null ? Math.min(Math.max(8, popoverPin.x - 110), SCREEN_W - 264) : 8;
  const popTop = popoverPin !== null ? Math.min(Math.max(8, popoverPin.y + 18), SCREEN_H - 196) : 8;

  return (
    <div
      ref={containerRef}
      className="bm-rev-overlay"
      data-mode={mode}
      style={mode === 'use' ? { pointerEvents: 'none' } : undefined}
    >
      {routeEdits.map((edit) => (
        <div
          key={edit.id}
          className="bm-rev-outline-edit"
          style={{
            left: edit.after.x,
            top: edit.after.y,
            width: edit.after.width,
            height: edit.after.height,
          }}
        />
      ))}
      {routeDeletes.map((del) => (
        <div
          key={del.id}
          className="bm-rev-outline-delete"
          style={{
            left: del.rect.x,
            top: del.rect.y,
            width: del.rect.width,
            height: del.rect.height,
          }}
        />
      ))}

      {mode !== 'use' ? (
        <div
          className="bm-rev-capture"
          onPointerMove={onCapturePointerMove}
          onPointerDown={onCapturePointerDown}
          onPointerLeave={() => setHover(null)}
        />
      ) : null}

      {hover !== null && mode === 'edit' ? (
        <div
          className="bm-rev-hover"
          style={{
            left: hover.rect.x,
            top: hover.rect.y,
            width: hover.rect.width,
            height: hover.rect.height,
          }}
        >
          <span className="bm-rev-hover-label">{hoverLabel(hover.identity, hover.rect)}</span>
        </div>
      ) : null}

      {selection !== null && selEff !== null && mode === 'edit' ? (
        <>
          <div
            className="bm-rev-selection"
            style={{ left: selEff.x, top: selEff.y, width: selEff.width, height: selEff.height }}
          >
            {HANDLES.map((handle) => (
              <span
                key={handle}
                className={`bm-rev-handle is-${handle}`}
                data-bm-rev-handle={handle}
                onPointerDown={onHandlePointerDown(handle)}
              />
            ))}
            <span className="bm-rev-hud">{hudText}</span>
          </div>
          <div className="bm-rev-actions" style={{ left: actionsLeft, top: actionsTop }}>
            <button type="button" onClick={() => selectRelative('parent')}>
              ↑ Parent
            </button>
            <button type="button" onClick={() => selectRelative('child')}>
              ↓ Child
            </button>
            <button type="button" onClick={toggleDeleteForSelection}>
              {selDeleted ? 'Restore' : 'Remove'}
            </button>
            <button type="button" onClick={resetSelectionEdit}>
              Reset
            </button>
          </div>
        </>
      ) : null}

      {routePins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          className="bm-rev-pin-badge"
          data-category={pin.category}
          style={{ left: pin.x, top: pin.y }}
          aria-label={`Pin ${pin.number}: ${pin.category}`}
          onClick={() => {
            onSelect({ kind: 'pin', id: pin.id });
            if (mode === 'pin') setPopoverPinId(pin.id);
          }}
        >
          {pin.number}
        </button>
      ))}

      {popoverPin !== null && mode === 'pin' ? (
        <div className="bm-rev-pin-popover" style={{ left: popLeft, top: popTop }}>
          <div className="bm-rev-pin-popover-head">
            <span className="bm-rev-pin-badge is-static" data-category={popoverPin.category}>
              {popoverPin.number}
            </span>
            <span className="bm-rev-pin-popover-title">
              {popoverPin.target?.componentName ?? popoverPin.target?.tagName ?? 'Pin'}
            </span>
          </div>
          <div className="bm-rev-pin-cats" role="group" aria-label="Pin category">
            {PIN_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={popoverPin.category === category}
                data-category={category}
                onClick={() => onUpdatePin({ ...popoverPin, category })}
              >
                {category[0]?.toUpperCase()}
                {category.slice(1)}
              </button>
            ))}
          </div>
          <textarea
            value={popoverComment}
            placeholder="What should change here?"
            rows={3}
            onChange={(event) => setPopoverComment(event.target.value)}
            onBlur={commitPopoverComment}
          />
          <div className="bm-rev-pin-popover-foot">
            <button
              type="button"
              className="is-danger"
              onClick={() => {
                onRemovePin(popoverPin.id);
                setPopoverPinId(null);
                if (selected?.kind === 'pin' && selected.id === popoverPin.id) onSelect(null);
              }}
            >
              Delete
            </button>
            <button type="button" className="is-primary" onClick={closePopover}>
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
