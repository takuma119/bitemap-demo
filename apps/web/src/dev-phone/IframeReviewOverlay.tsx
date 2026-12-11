/**
 * Interactive review overlay rendered inside the dev-phone screen (aligned
 * 1:1 with the 402×874 iframe, scaling with the phone frame). In `use` mode
 * it is click-through except for pin badges; in `edit` mode it captures the
 * pointer, identifies the element under it via `elementsFromPoint` (logical
 * coords = client offset divided by the current Fit/100% scale), and offers
 * drag-move/resize with the 8 handles (8px Shift snap) plus Remove/Restore
 * for existing DOM elements; in `add`
 * mode a drag stamps a basic wireframe shape that can be moved, resized,
 * labelled and deleted; in `pin` mode a click drops a numbered category pin
 * with an inline popover. Current-route edits/deletes are previewed in the
 * iframe DOM and cleaned up on exit/unmount.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactElement, RefObject } from 'react';

import {
  applyEditPreview,
  clearAllPreviews,
  findElementByIdentity,
  getViewportRect,
  inspectElement,
  promoteSemanticTarget,
  reconcilePreviews,
  snapValue,
} from './elementInspector';
import { getReviewStrings, useReviewLang } from './reviewI18n';
import type { ReviewLang, ReviewStrings } from './reviewI18n';
import type {
  AddedShape,
  BasicShapeKind,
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
  /** Reviewer language; falls back to the stored choice when omitted. */
  lang?: ReviewLang;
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
  additions: AddedShape[];
  /** Shape stamped by `add` mode drags/clicks (the subbar picker). */
  additionShapeKind: BasicShapeKind;
  pins: ReviewPin[];
  selected: ReviewSelection;
  onSelect: (selection: ReviewSelection) => void;
  onAddEdit: (edit: LayoutEdit) => void;
  onUpdateEdit: (edit: LayoutEdit) => void;
  onRemoveEdit: (id: string) => void;
  onAddDelete: (del: DeleteMark) => void;
  onRemoveDelete: (id: string) => void;
  onAddAddition: (shape: AddedShape) => void;
  onUpdateAddition: (shape: AddedShape) => void;
  onRemoveAddition: (id: string) => void;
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
  el: Element;
  base: Rect;
  identity: ElementIdentity;
  editId: string | null;
  route: string;
  theme: ReviewTheme;
  moved: boolean;
  cleanup: () => void;
}

interface AdditionSelectionState {
  id: string;
  shape: BasicShapeKind;
  rect: Rect;
  label: string;
}

interface AdditionDragState {
  id: string;
  kind: 'move' | 'resize';
  handle: HandleDir | null;
  startX: number;
  startY: number;
  startRect: Rect;
  moved: boolean;
  cleanup: () => void;
}

interface DrawState {
  startX: number;
  startY: number;
  shape: BasicShapeKind;
  cleanup: () => void;
}

/** Default stamp size for a click (no drag) per shape kind. */
const DEFAULT_SHAPE_SIZES: Record<BasicShapeKind, { width: number; height: number }> = {
  box: { width: 160, height: 80 },
  pill: { width: 120, height: 36 },
  circle: { width: 48, height: 48 },
  text: { width: 160, height: 24 },
};
const MIN_SHAPE_SIZE = 8;
const DRAW_STAMP_THRESHOLD = 8;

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

/** Clamps a rect inside the 402×874 screen (keeping its size). */
function clampRectInside(rect: Rect): Rect {
  const width = Math.min(rect.width, SCREEN_W);
  const height = Math.min(rect.height, SCREEN_H);
  return {
    x: round1(Math.min(Math.max(0, rect.x), SCREEN_W - width)),
    y: round1(Math.min(Math.max(0, rect.y), SCREEN_H - height)),
    width: round1(width),
    height: round1(height),
  };
}

/** Rect spanned by two logical points, clamped inside the screen. */
function rectFromPoints(ax: number, ay: number, bx: number, by: number): Rect {
  return clampRectInside({
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    width: Math.abs(bx - ax),
    height: Math.abs(by - ay),
  });
}

/** Default-size rect centred on a point, clamped inside the screen. */
function stampRectAt(shape: BasicShapeKind, point: { x: number; y: number }): Rect {
  const size = DEFAULT_SHAPE_SIZES[shape];
  return clampRectInside({
    x: point.x - size.width / 2,
    y: point.y - size.height / 2,
    width: size.width,
    height: size.height,
  });
}

function pointInRect(point: { x: number; y: number }, rect: Rect, pad = 0): boolean {
  return (
    point.x >= rect.x - pad &&
    point.x <= rect.x + rect.width + pad &&
    point.y >= rect.y - pad &&
    point.y <= rect.y + rect.height + pad
  );
}

/** Full-bleed shell/backdrop wrappers that carry no selectable component. */
const EMPTY_BACKDROP_CLASSES = new Set([
  'ph-stage',
  'ph-view',
  'pg',
  'pg-sc',
  'bm-map-ui',
  'bm-map-host',
  'bm-map-canvas',
  'maplibregl-canvas-container',
  'maplibregl-map',
]);

/**
 * True when `el` is empty page space rather than a selectable component:
 * the document shell (`body`/`html`/`#root`), a map canvas, a known
 * full-bleed backdrop wrapper, or a large non-interactive container with
 * no direct text covering most of the iframe viewport. Clicking or
 * hovering such an element should deselect instead of selecting the
 * whole screen background.
 */
function isEmptyBackdropElement(el: Element, doc: Document): boolean {
  if (el === doc.body || el === doc.documentElement || el.id === 'root') return true;
  if (el.tagName === 'CANVAS') return true;
  for (const cls of Array.from(el.classList)) {
    if (EMPTY_BACKDROP_CLASSES.has(cls)) return true;
  }
  if (el.tagName === 'DIV' || el.tagName === 'MAIN' || el.tagName === 'SECTION') {
    let hasDirectText = false;
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3 && (child.textContent ?? '').trim() !== '') {
        hasDirectText = true;
        break;
      }
    }
    if (!hasDirectText) {
      const vw = doc.documentElement?.clientWidth || doc.defaultView?.innerWidth || SCREEN_W;
      const vh = doc.documentElement?.clientHeight || doc.defaultView?.innerHeight || SCREEN_H;
      const rect = el.getBoundingClientRect();
      if (rect.width >= vw * 0.85 && rect.height >= vh * 0.85) return true;
    }
  }
  return false;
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

/** Hover label: `<ComponentName> .bm-card · 340×96`. */
function hoverLabel(identity: ElementIdentity, rect: Rect): string {
  const name = identity.componentName ?? identity.tagName;
  const bmClass = identity.classes.find((cls) => cls.startsWith('bm-'));
  const hook = bmClass !== undefined ? ` .${bmClass}` : '';
  return `${name}${hook} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
}

export function IframeReviewOverlay(props: IframeReviewOverlayProps): ReactElement | null {
  const {
    lang: langProp,
    iframeRef,
    scale,
    reviewActive,
    mode,
    onModeChange,
    routePath,
    theme,
    edits,
    deletes,
    additions,
    additionShapeKind,
    pins,
    selected,
    onSelect,
    onAddEdit,
    onUpdateEdit,
    onRemoveEdit,
    onAddDelete,
    onRemoveDelete,
    onAddAddition,
    onUpdateAddition,
    onRemoveAddition,
    onAddPin,
    onUpdatePin,
    onRemovePin,
    onUndo,
    onRedo,
  } = props;

  const [storedLang] = useReviewLang();
  const t = getReviewStrings(langProp ?? storedLang);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const selectionRef = useRef<SelectionState | null>(null);
  const additionDragRef = useRef<AdditionDragState | null>(null);
  const drawRef = useRef<DrawState | null>(null);
  const additionSelRef = useRef<AdditionSelectionState | null>(null);
  const additionsRef = useRef<AddedShape[]>(additions);
  const prevDeletesRef = useRef<DeleteMark[]>(deletes);

  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [additionSel, setAdditionSel] = useState<AdditionSelectionState | null>(null);
  const [additionLabel, setAdditionLabel] = useState('');
  const [drawingRect, setDrawingRect] = useState<Rect | null>(null);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [popoverPinId, setPopoverPinId] = useState<string | null>(null);
  const [popoverComment, setPopoverComment] = useState('');
  const [docNonce, setDocNonce] = useState(0);
  // Previous-prop trackers for render-phase adjustments (see below).
  const [prevRoutePath, setPrevRoutePath] = useState(routePath);
  const [prevMode, setPrevMode] = useState(mode);
  const [prevReviewActive, setPrevReviewActive] = useState(reviewActive);
  const [prevSelectedKey, setPrevSelectedKey] = useState('');
  const [prevPopoverId, setPrevPopoverId] = useState<string | null>(null);

  useEffect(() => {
    selectionRef.current = selection;
    additionSelRef.current = additionSel;
    additionsRef.current = additions;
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
      setAdditionSel(null);
      if (existing !== undefined) onSelect({ kind: 'edit', id: existing.id });
      else onSelect(null);
      return next;
    },
    [getDoc, edits, routePath, onSelect],
  );

  /** Clears every local selection (element + added shape) and the shared one. */
  const clearSelections = useCallback((): void => {
    setSelection(null);
    setAdditionSel(null);
    setHover(null);
    onSelect(null);
  }, [onSelect]);

  /**
   * Removes the selection's edit AND clears the selection box (local state
   * plus the shared selection), so Reset never leaves a ghost box behind.
   */
  const resetSelectionEdit = useCallback((): void => {
    const sel = selectionRef.current;
    if (sel !== null && sel.editId !== null) onRemoveEdit(sel.editId);
    clearSelections();
  }, [clearSelections, onRemoveEdit]);

  /**
   * Toggles the delete mark for the current element selection (mini-bar
   * Remove/Restore and Delete/Backspace). Removing hides the element
   * completely in the iframe, so it records `sel.base` (the true original
   * position on the clean `before` screenshot, where the annotated REMOVE
   * box is drawn) and immediately clears every selection state — there is
   * no box left to show on a hidden element. Restoring drops the mark and
   * clears the selection too. The preview effect re-applies previews from
   * `deletes`, so dropping the mark restores the element's inline styles
   * via `clearAllPreviews`/`applyDeletePreview` too.
   */
  const toggleDeleteForSelection = useCallback((): void => {
    const sel = selectionRef.current;
    if (sel === null) return;
    const existing = deletes.find(
      (del) => del.route === routePath && del.target.selector === sel.identity.selector,
    );
    if (existing !== undefined) {
      onRemoveDelete(existing.id);
      setSelection(null);
      setAdditionSel(null);
      setHover(null);
      onSelect(null);
      return;
    }
    const id = newId('delete');
    const del: DeleteMark = {
      id,
      route: routePath,
      theme,
      target: sel.identity,
      rect: sel.base,
    };
    onAddDelete(del);
    setSelection(null);
    setAdditionSel(null);
    setHover(null);
    onSelect(null);
  }, [deletes, routePath, theme, onAddDelete, onRemoveDelete, onSelect]);

  /** Selects a placed addition (add/edit modes) and seeds its label input. */
  const selectAddition = useCallback(
    (shape: AddedShape): AdditionSelectionState => {
      const next: AdditionSelectionState = {
        id: shape.id,
        shape: shape.shape,
        rect: shape.rect,
        label: shape.label,
      };
      setAdditionSel(next);
      setSelection(null);
      setAdditionLabel(shape.label);
      onSelect({ kind: 'addition', id: shape.id });
      return next;
    },
    [onSelect],
  );

  /** Deletes the selected added shape and clears the selection. */
  const deleteSelectedAddition = useCallback((): void => {
    const sel = additionSelRef.current;
    if (sel === null) return;
    onRemoveAddition(sel.id);
    setAdditionSel(null);
    onSelect(null);
  }, [onRemoveAddition, onSelect]);

  /** Commits the addition popover label when it changed. */
  const commitAdditionLabel = useCallback((): void => {
    const sel = additionSelRef.current;
    if (sel === null) return;
    const latest = additionsRef.current.find((a) => a.id === sel.id);
    if (latest === undefined || latest.label === additionLabel) return;
    onUpdateAddition({ ...latest, label: additionLabel });
  }, [additionLabel, onUpdateAddition]);

  /** Commits edited addition rects against the latest draft shape. */
  const commitAdditionRect = useCallback(
    (id: string, rect: Rect): void => {
      const latest = additionsRef.current.find((a) => a.id === id);
      if (latest === undefined) return;
      onUpdateAddition({ ...latest, rect });
    },
    [onUpdateAddition],
  );

  /** Starts a move/resize drag on the selected addition; commits on pointer-up. */
  const startAdditionDrag = useCallback(
    (
      kind: 'move' | 'resize',
      handle: HandleDir | null,
      startPoint: { x: number; y: number },
      sel: AdditionSelectionState,
    ): void => {
      const drag: AdditionDragState = {
        id: sel.id,
        kind,
        handle,
        startX: startPoint.x,
        startY: startPoint.y,
        startRect: sel.rect,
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
        const start = drag.startRect;
        let rect: Rect = start;
        if (drag.kind === 'move') {
          rect = {
            ...start,
            x: start.x + ddx,
            y: start.y + ddy,
          };
        } else if (drag.handle !== null) {
          let { x, y, width, height } = start;
          if (drag.handle.includes('e')) width += ddx;
          if (drag.handle.includes('w')) {
            width -= ddx;
            x += ddx;
          }
          if (drag.handle.includes('s')) height += ddy;
          if (drag.handle.includes('n')) {
            height -= ddy;
            y += ddy;
          }
          if (width < MIN_SHAPE_SIZE) {
            if (drag.handle.includes('w')) x -= MIN_SHAPE_SIZE - width;
            width = MIN_SHAPE_SIZE;
          }
          if (height < MIN_SHAPE_SIZE) {
            if (drag.handle.includes('n')) y -= MIN_SHAPE_SIZE - height;
            height = MIN_SHAPE_SIZE;
          }
          rect = { x, y, width, height };
        }
        rect = clampRectInside({
          x: round1(rect.x),
          y: round1(rect.y),
          width: round1(rect.width),
          height: round1(rect.height),
        });
        if (
          rect.x !== drag.startRect.x ||
          rect.y !== drag.startRect.y ||
          rect.width !== drag.startRect.width ||
          rect.height !== drag.startRect.height
        ) {
          const current = additionSelRef.current;
          drag.moved =
            current === null ||
            rect.x !== current.rect.x ||
            rect.y !== current.rect.y ||
            rect.width !== current.rect.width ||
            rect.height !== current.rect.height;
        }
        setAdditionSel((prev) => (prev !== null && prev.id === drag.id ? { ...prev, rect } : prev));
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        additionDragRef.current = null;
        if (!drag.moved) return;
        const current = additionSelRef.current;
        if (current === null || current.id !== drag.id) return;
        commitAdditionRect(current.id, current.rect);
      };
      drag.cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      additionDragRef.current = drag;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [toLogical, commitAdditionRect],
  );

  /** Draws a new shape in `add` mode: drag previews, click stamps a default. */
  const startShapeDraw = useCallback(
    (startPoint: { x: number; y: number }): void => {
      const draw: DrawState = {
        startX: startPoint.x,
        startY: startPoint.y,
        shape: additionShapeKind,
        cleanup: () => undefined,
      };
      const onMove = (event: PointerEvent): void => {
        const point = toLogical(event.clientX, event.clientY);
        if (point === null) return;
        const endX = event.shiftKey ? snapValue(point.x) : point.x;
        const endY = event.shiftKey ? snapValue(point.y) : point.y;
        const startX = event.shiftKey ? snapValue(draw.startX) : draw.startX;
        const startY = event.shiftKey ? snapValue(draw.startY) : draw.startY;
        setDrawingRect(rectFromPoints(startX, startY, endX, endY));
      };
      const onUp = (event: PointerEvent): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        drawRef.current = null;
        const point = toLogical(event.clientX, event.clientY);
        const endX =
          event.shiftKey && point !== null ? snapValue(point.x) : (point?.x ?? draw.startX);
        const endY =
          event.shiftKey && point !== null ? snapValue(point.y) : (point?.y ?? draw.startY);
        const startX = event.shiftKey ? snapValue(draw.startX) : draw.startX;
        const startY = event.shiftKey ? snapValue(draw.startY) : draw.startY;
        const dragged = rectFromPoints(startX, startY, endX, endY);
        const isClick =
          Math.abs(endX - startX) < DRAW_STAMP_THRESHOLD &&
          Math.abs(endY - startY) < DRAW_STAMP_THRESHOLD;
        const rect = isClick
          ? stampRectAt(draw.shape, { x: draw.startX, y: draw.startY })
          : dragged;
        setDrawingRect(null);
        const shape: AddedShape = {
          id: newId('add'),
          route: routePath,
          theme,
          shape: draw.shape,
          rect,
          label: '',
        };
        onAddAddition(shape);
        selectAddition(shape);
      };
      draw.cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      drawRef.current = draw;
      setDrawingRect(rectFromPoints(startPoint.x, startPoint.y, startPoint.x, startPoint.y));
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [toLogical, additionShapeKind, routePath, theme, onAddAddition, selectAddition],
  );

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
        el: sel.el,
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
        // Keep the resized element at least 8px in each dimension.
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
            drag.el,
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
        // Commit from the drag's own deltas, never stale React state: the
        // last pointermove may not have flushed through setSelection yet.
        const deltas: Deltas = { dx: drag.dx, dy: drag.dy, dw: drag.dw, dh: drag.dh };
        const edit = buildEdit({
          id: current.editId ?? newId('edit'),
          route: drag.route,
          theme: drag.theme,
          identity: current.identity,
          base: current.base,
          deltas,
        });
        const doc = getDoc();
        if (doc !== null) applyEditPreview(doc, edit, drag.el);
        if (current.editId !== null) onUpdateEdit(edit);
        else onAddEdit(edit);
        setSelection({ ...current, ...deltas, editId: edit.id });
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

  /** Topmost placed addition at a logical point on this route, if any. */
  const additionAt = useCallback(
    (point: { x: number; y: number }): AddedShape | null => {
      const routeAdditions = additions.filter((a) => a.route === routePath);
      for (let i = routeAdditions.length - 1; i >= 0; i -= 1) {
        const candidate = routeAdditions[i];
        if (candidate !== undefined && pointInRect(point, candidate.rect)) return candidate;
      }
      return null;
    },
    [additions, routePath],
  );

  /** Capture-layer hover (edit): outline the promoted target. */
  const onCapturePointerMove = (event: ReactPointerEvent): void => {
    if (dragRef.current !== null || additionDragRef.current !== null || drawRef.current !== null) {
      return;
    }
    const point = toLogical(event.clientX, event.clientY);
    if (point === null) return;
    if (mode !== 'edit') {
      setHover(null);
      return;
    }
    if (additionAt(point) !== null) {
      setHover(null);
      return;
    }
    if (selection !== null) {
      const eff = effectiveRect(selection);
      if (pointInRect(point, eff, 2)) {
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
    if (isEmptyBackdropElement(hit, doc)) {
      setHover(null);
      return;
    }
    const promoted = promoteSemanticTarget(hit, doc);
    if (isEmptyBackdropElement(promoted, doc)) {
      setHover(null);
      return;
    }
    setHover({ identity: inspectElement(promoted), rect: getViewportRect(promoted) });
  };

  /**
   * Capture-layer press: pin drop (pin), shape select/move or draw (add),
   * shape select/move or element select/move-drag (edit). Clicking empty
   * background in edit mode deselects cleanly.
   */
  const onCapturePointerDown = (event: ReactPointerEvent): void => {
    if (event.button !== 0) return;
    const point = toLogical(event.clientX, event.clientY);
    if (point === null) return;
    if (mode === 'pin') {
      dropPinAt(point);
      return;
    }
    if (mode !== 'edit' && mode !== 'add') return;
    const hitShape = additionAt(point);
    if (hitShape !== null) {
      const sel =
        additionSel !== null && additionSel.id === hitShape.id
          ? additionSel
          : selectAddition(hitShape);
      event.preventDefault();
      startAdditionDrag('move', null, point, sel);
      return;
    }
    if (mode === 'add') {
      event.preventDefault();
      startShapeDraw(point);
      return;
    }
    let sel = selection;
    const eff = sel !== null ? effectiveRect(sel) : null;
    const inside = eff !== null && pointInRect(point, eff, 2);
    if (!inside) {
      // Deleted elements are hidden (`display: none`), so there is no
      // outline to click: restore them from the drawer list or Undo.
      const hit = elementAt(point.x, point.y);
      const doc = getDoc();
      if (hit === null || doc === null || isEmptyBackdropElement(hit, doc)) {
        clearSelections();
        return;
      }
      const promoted = promoteSemanticTarget(hit, doc);
      if (isEmptyBackdropElement(promoted, doc)) {
        clearSelections();
        return;
      }
      sel = selectElement(hit, true);
      if (sel === null) {
        clearSelections();
        return;
      }
    }
    if (sel === null) return;
    event.preventDefault();
    startDrag('move', null, point, sel);
  };

  /** Addition resize-handle press: starts a resize drag with that handle. */
  const onAdditionHandlePointerDown =
    (handle: HandleDir) =>
    (event: ReactPointerEvent): void => {
      event.stopPropagation();
      if (event.button !== 0 || additionSel === null) return;
      const point = toLogical(event.clientX, event.clientY);
      if (point === null) return;
      startAdditionDrag('resize', handle, point, additionSel);
    };

  /** Existing-element resize-handle press: starts a resize drag. */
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

  // Reconcile current-route previews whenever the draft/route/doc changes;
  // clear everything when review turns off. Reconciling updates active
  // elements in place (never clearing them first), so a just-dropped drag
  // stays locked at its position instead of teleporting to the origin and
  // back. A delayed second pass covers SPA renders that settle after the
  // route state updates; it is skipped while a drag is in flight (the
  // drag owns the preview, and in-place updates cause no flicker anyway).
  useEffect(() => {
    const applyPreviews = (): void => {
      const doc = getDoc();
      if (doc === null) return;
      if (!reviewActive) {
        clearAllPreviews(doc);
        return;
      }
      const routeEdits = edits.filter((edit) => edit.route === routePath);
      const routeDeletes = deletes.filter((del) => del.route === routePath);
      reconcilePreviews(doc, routeEdits, routeDeletes);
    };
    applyPreviews();
    const timer = window.setTimeout(() => {
      if (dragRef.current !== null) return;
      applyPreviews();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [reviewActive, routePath, edits, deletes, docNonce, getDoc]);

  // Render-phase adjustments for prop changes (documented React pattern):
  // route changes drop stale selection/hover/popover, mode changes drop
  // hover/popover, a newly selected pin opens its popover, and the popover
  // textarea reseeds only when its target changes (not per keystroke).
  if (prevRoutePath !== routePath) {
    setPrevRoutePath(routePath);
    setSelection(null);
    setAdditionSel(null);
    setDrawingRect(null);
    setHover(null);
    setPopoverPinId(null);
  }
  if (prevMode !== mode) {
    setPrevMode(mode);
    setHover(null);
    if (mode !== 'pin') setPopoverPinId(null);
    else if (selected?.kind === 'pin') setPopoverPinId(selected.id);
  }
  if (prevReviewActive !== reviewActive) {
    setPrevReviewActive(reviewActive);
    if (!reviewActive) {
      setSelection(null);
      setAdditionSel(null);
      setDrawingRect(null);
      setHover(null);
      setPopoverPinId(null);
    }
  }
  if (edits.length === 0 && selection !== null && selection.editId !== null) {
    setSelection(null);
  }
  const selectedKey = selected !== null ? `${selected.kind}:${selected.id}` : '';
  if (selectedKey !== prevSelectedKey) {
    setPrevSelectedKey(selectedKey);
    // Stuck-box fix: when the shared selection clears (drawer remove,
    // Reset All, ...), drop the matching local selection too — unless the
    // overlay just replaced it with a fresh unsaved element selection.
    if (selected === null && prevSelectedKey !== '') {
      const separator = prevSelectedKey.indexOf(':');
      const prevKind = prevSelectedKey.slice(0, separator);
      const prevId = prevSelectedKey.slice(separator + 1);
      if (prevKind === 'edit' && selection !== null && selection.editId === prevId) {
        setSelection(null);
      }
      if (prevKind === 'delete' && selection !== null) {
        // Stuck-box fix: a cleared delete selection (Restore in the mini-bar
        // or drawer, Reset All) must drop the local box. When the mark still
        // exists, only clear if the box is still on that mark's element (a
        // fresh selection elsewhere must survive); when the mark is gone,
        // the box was showing the restored element, so always clear it.
        const prevDel = deletes.find((del) => del.id === prevId);
        if (prevDel === undefined || prevDel.target.selector === selection.identity.selector) {
          setSelection(null);
        }
      }
      if (prevKind === 'addition' && additionSel !== null && additionSel.id === prevId) {
        setAdditionSel(null);
      }
    }
    if (selected?.kind === 'pin' && mode === 'pin') setPopoverPinId(selected.id);
  }
  if (popoverPinId !== prevPopoverId) {
    setPrevPopoverId(popoverPinId);
    setPopoverComment(popoverPin?.comment ?? '');
  }

  // Drawer-driven selection for edits resolves against the iframe DOM,
  // which settles after paint/route render: resolve in rAF with one
  // delayed retry (mirrors the preview effect's second pass). Deletes
  // never resolve to a local box: the element is hidden, and restores
  // happen from the drawer list or Undo.
  useEffect(() => {
    if (selected === null || selected.kind === 'pin' || selected.kind === 'delete') {
      return undefined;
    }
    let cancelled = false;
    let found = false;
    const resolveSelection = (): void => {
      // A retry landing mid-drag must never overwrite the active drag's
      // selection with the drawer-resolved one.
      if (cancelled || found || dragRef.current !== null || additionDragRef.current !== null) {
        return;
      }
      if (selected.kind === 'addition') {
        const addition = additions.find((a) => a.id === selected.id);
        if (addition === undefined || addition.route !== routePath) return;
        found = true;
        setAdditionSel({
          id: addition.id,
          shape: addition.shape,
          rect: addition.rect,
          label: addition.label,
        });
        setAdditionLabel(addition.label);
        setSelection(null);
        return;
      }
      const doc = getDoc();
      if (doc === null) return;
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
      setAdditionSel(null);
    };
    const raf = window.requestAnimationFrame(resolveSelection);
    const retry = window.setTimeout(resolveSelection, 120);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(retry);
    };
  }, [selected, edits, additions, routePath, docNonce, getDoc]);

  // Stuck-box fix (drawer path): when a delete mark disappears without the
  // shared selection pointing at it (e.g. Restore clicked in the drawer for
  // an unselected mark), drop a local selection box still showing that
  // element. The preview effect restores its inline styles from `deletes`.
  useEffect(() => {
    const prev = prevDeletesRef.current;
    prevDeletesRef.current = deletes;
    const removed = prev.filter((del) => !deletes.some((next) => next.id === del.id));
    if (removed.length === 0) return;
    const sel = selectionRef.current;
    if (sel !== null && removed.some((del) => del.target.selector === sel.identity.selector)) {
      setSelection(null);
    }
  }, [deletes]);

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
      else if (key === 'a' || key === 'A') onModeChange('add');
      else if (key === 'p' || key === 'P') onModeChange('pin');
      else if (key === 'Delete' || key === 'Backspace') {
        // Added shapes delete outright; existing elements toggle their
        // delete mark (Remove / Restore) instead.
        if (additionSelRef.current !== null) {
          event.preventDefault();
          deleteSelectedAddition();
        } else if (selectionRef.current !== null) {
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
        if (drawRef.current !== null) {
          drawRef.current.cleanup();
          drawRef.current = null;
          setDrawingRect(null);
        } else if (popoverPinId !== null) setPopoverPinId(null);
        else clearSelections();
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
    deleteSelectedAddition,
    toggleDeleteForSelection,
    clearSelections,
    selectRelative,
  ]);

  // Unmount/leave: remove drag listeners and restore iframe inline styles.
  useEffect(() => {
    return () => {
      dragRef.current?.cleanup();
      dragRef.current = null;
      additionDragRef.current?.cleanup();
      additionDragRef.current = null;
      drawRef.current?.cleanup();
      drawRef.current = null;
      const doc = getDoc();
      if (doc !== null) clearAllPreviews(doc);
    };
  }, [getDoc]);

  if (!reviewActive) return null;

  const routeAdditions = additions.filter((a) => a.route === routePath);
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
  const additionPopLeft =
    additionSel !== null ? Math.min(Math.max(8, additionSel.rect.x), SCREEN_W - 264) : 8;
  const additionPopTop =
    additionSel !== null
      ? additionSel.rect.y + additionSel.rect.height + 44 <= SCREEN_H
        ? additionSel.rect.y + additionSel.rect.height + 8
        : Math.max(8, additionSel.rect.y - 88)
      : 8;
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
      {routeAdditions.map((addition) => {
        const liveRect =
          additionSel !== null && additionSel.id === addition.id ? additionSel.rect : addition.rect;
        const liveLabel =
          additionSel !== null && additionSel.id === addition.id ? additionLabel : addition.label;
        const liveBadgeText =
          liveLabel.trim() !== ''
            ? `${t.addedBadge(shapeLabel(addition.shape, t))} · ${liveLabel}`
            : t.addedBadge(shapeLabel(addition.shape, t));
        return (
          <div
            key={addition.id}
            className={`bm-rev-added-shape is-${addition.shape}`}
            data-addition-id={addition.id}
            data-bm-rev-addition={addition.shape}
            style={{
              left: liveRect.x,
              top: liveRect.y,
              width: liveRect.width,
              height: liveRect.height,
            }}
          >
            <span className="bm-rev-added-badge">{liveBadgeText}</span>
            {addition.shape === 'text' ? (
              <span className="bm-rev-added-text-bars" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            ) : null}
            {liveLabel.trim() !== '' ? (
              <span className="bm-rev-added-label">{liveLabel}</span>
            ) : null}
          </div>
        );
      })}
      {drawingRect !== null ? (
        <div
          className={`bm-rev-add-draw-preview is-${additionShapeKind}`}
          style={{
            left: drawingRect.x,
            top: drawingRect.y,
            width: drawingRect.width,
            height: drawingRect.height,
          }}
        />
      ) : null}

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
              {t.parent}
            </button>
            <button type="button" onClick={() => selectRelative('child')}>
              {t.child}
            </button>
            <button type="button" onClick={toggleDeleteForSelection}>
              {selDeleted ? t.restoreElement : t.removeElement}
            </button>
            <button type="button" onClick={resetSelectionEdit}>
              {t.resetElement}
            </button>
          </div>
        </>
      ) : null}

      {additionSel !== null && (mode === 'edit' || mode === 'add') ? (
        <>
          <div
            className="bm-rev-addition-selection"
            style={{
              left: additionSel.rect.x,
              top: additionSel.rect.y,
              width: additionSel.rect.width,
              height: additionSel.rect.height,
            }}
          >
            {HANDLES.map((handle) => (
              <span
                key={handle}
                className={`bm-rev-handle is-${handle}`}
                data-bm-rev-handle={handle}
                onPointerDown={onAdditionHandlePointerDown(handle)}
              />
            ))}
          </div>
          <div
            className="bm-rev-addition-popover"
            style={{ left: additionPopLeft, top: additionPopTop }}
          >
            <input
              type="text"
              value={additionLabel}
              placeholder={t.shapePurposePlaceholder}
              aria-label={t.addedShapePurposeAria}
              onChange={(event) => setAdditionLabel(event.target.value)}
              onBlur={commitAdditionLabel}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitAdditionLabel();
                  event.currentTarget.blur();
                }
              }}
            />
            <button type="button" className="is-danger" onClick={deleteSelectedAddition}>
              {t.deleteElement}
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
          aria-label={t.pinAria(pin.number, pinCategoryLabel(pin.category, t))}
          onClick={() => {
            setSelection(null);
            setAdditionSel(null);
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
              {popoverPin.target?.componentName ?? popoverPin.target?.tagName ?? t.pinFallback}
            </span>
          </div>
          <div className="bm-rev-pin-cats" role="group" aria-label={t.pinCategoryAria}>
            {PIN_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={popoverPin.category === category}
                data-category={category}
                onClick={() => onUpdatePin({ ...popoverPin, category })}
              >
                {pinCategoryLabel(category, t)}
              </button>
            ))}
          </div>
          <textarea
            value={popoverComment}
            placeholder={t.pinChangePlaceholder}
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
              {t.deleteElement}
            </button>
            <button type="button" className="is-primary" onClick={closePopover}>
              {t.done}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
