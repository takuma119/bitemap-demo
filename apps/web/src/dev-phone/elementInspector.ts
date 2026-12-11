/**
 * Element inspection + preview helpers for the dev-only visual review
 * overlay. Everything here operates on the iframe document from the outer
 * shell: identify the element under the pointer (selector + React component
 * ancestry), promote tiny inline nodes to their semantic container, apply
 * non-destructive move/resize/delete previews, and composite annotated
 * screenshots for feedback. Pure DOM utilities, no React.
 */
import type {
  AddedShape,
  BasicShapeKind,
  DeleteMark,
  ElementIdentity,
  LayoutEdit,
  Rect,
  ReviewPin,
} from './reviewTypes';

const FIBER_KEY_PREFIX = '__reactFiber$';
const MAX_FIBER_LEVELS = 8;
const MAX_TEXT_SNIPPET = 80;
/** Inline tags promoted to a semantic ancestor when clicked/hovered. */
const TINY_INLINE_TAGS = new Set(['span', 'svg', 'path', 'img', 'i', 'small', 'strong', 'b']);
const PREVIEW_MARKER = 'data-bm-rev-preview';
/** CSS properties previews may touch, with their original-value stash attr. */
const PREVIEW_PROPS: { css: string; attr: string }[] = [
  { css: 'transform', attr: 'data-bm-rev-orig-transform' },
  { css: 'transition', attr: 'data-bm-rev-orig-transition' },
  { css: 'width', attr: 'data-bm-rev-orig-width' },
  { css: 'height', attr: 'data-bm-rev-orig-height' },
  { css: 'outline', attr: 'data-bm-rev-orig-outline' },
  { css: 'opacity', attr: 'data-bm-rev-orig-opacity' },
  { css: 'filter', attr: 'data-bm-rev-orig-filter' },
  { css: 'text-decoration', attr: 'data-bm-rev-orig-text-decoration' },
  { css: 'display', attr: 'data-bm-rev-orig-display' },
];

const PIN_COLORS: Record<ReviewPin['category'], string> = {
  change: '#f59e0b',
  remove: '#dc2626',
  keep: '#16a34a',
  note: '#2563eb',
};

const ADDITION_STROKE = '#0d9488';
const ADDITION_FILL = 'rgb(13 148 136 / 0.14)';
const ADDITION_SHAPE_LABELS: Record<BasicShapeKind, string> = {
  box: 'BOX',
  pill: 'PILL',
  circle: 'CIRCLE',
  text: 'TEXT',
};

/** Rounds to one decimal (and normalises `-0` to `0`). */
function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Snaps a delta to a grid (Shift-drag in the overlay, default 8 px).
 * Grid must be positive; a non-positive grid returns the value unchanged.
 */
export function snapValue(value: number, grid = 8): number {
  if (!Number.isFinite(value) || !Number.isFinite(grid) || grid <= 0) return value;
  const snapped = Math.round(value / grid) * grid;
  return snapped === 0 ? 0 : snapped;
}

/** Escapes a value for a double-quoted attribute selector. */
function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Escapes an id/class token for a selector (CSS.escape when available). */
function escapeIdent(value: string): string {
  const css = (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS;
  if (css !== undefined && typeof css.escape === 'function') return css.escape(value);
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

/** Collapsed, trimmed text content capped at 80 chars. */
function textSnippetOf(el: Element): string {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text.length > MAX_TEXT_SNIPPET ? text.slice(0, MAX_TEXT_SNIPPET) : text;
}

/** `tag:nth-of-type(n)` segment for `el` among its same-tag siblings. */
function nthOfTypeSegment(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const parent = el.parentElement;
  if (parent === null) return tag;
  let index = 1;
  for (const sibling of Array.from(parent.children)) {
    if (sibling === el) break;
    if (sibling.tagName === el.tagName) index += 1;
  }
  return `${tag}:nth-of-type(${index})`;
}

/** First `bm-*` class on the element, if any (v5 component hook). */
function semanticClass(el: Element): string | null {
  for (const cls of Array.from(el.classList)) {
    if (cls.startsWith('bm-')) return cls;
  }
  return null;
}

/**
 * Builds a stable CSS selector for `el`: test id first, then id, then a
 * semantic `bm-*` class, then a short parent-anchored `nth-of-type` path
 * (anchored on the nearest ancestor carrying one of the stronger hooks).
 */
export function buildSelector(el: Element): string {
  const testId = el.getAttribute('data-testid');
  if (testId !== null && testId !== '') return `[data-testid="${escapeAttrValue(testId)}"]`;
  if (el.id !== '') return `#${escapeIdent(el.id)}`;
  const bmClass = semanticClass(el);
  if (bmClass !== null) return `${el.tagName.toLowerCase()}.${escapeIdent(bmClass)}`;

  const segments: string[] = [nthOfTypeSegment(el)];
  let ancestor = el.parentElement;
  let depth = 0;
  while (ancestor !== null && depth < 4) {
    const anchorTestId = ancestor.getAttribute('data-testid');
    if (anchorTestId !== null && anchorTestId !== '') {
      segments.unshift(`[data-testid="${escapeAttrValue(anchorTestId)}"]`);
      break;
    }
    if (ancestor.id !== '') {
      segments.unshift(`#${escapeIdent(ancestor.id)}`);
      break;
    }
    const anchorClass = semanticClass(ancestor);
    if (anchorClass !== null) {
      segments.unshift(`${ancestor.tagName.toLowerCase()}.${escapeIdent(anchorClass)}`);
      break;
    }
    segments.unshift(nthOfTypeSegment(ancestor));
    ancestor = ancestor.parentElement;
    depth += 1;
  }
  return segments.join(' > ');
}

/** One React fiber record, loosely typed (dev-only introspection). */
interface FiberLike {
  type?: unknown;
  return?: FiberLike | null;
  _debugSource?: { fileName?: unknown; lineNumber?: unknown } | null;
  _debugStack?: unknown;
}

/** Finds the React 19 fiber key (`__reactFiber$…`) owned by `el`. */
function findFiber(el: Element): FiberLike | null {
  const record = el as unknown as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(record)) {
    if (key.startsWith(FIBER_KEY_PREFIX)) {
      const fiber = record[key];
      if (fiber !== null && typeof fiber === 'object') return fiber;
    }
  }
  return null;
}

/** Component display name for a fiber `type`, or null for host/internal. */
function componentNameOfType(type: unknown): string | null {
  if (typeof type !== 'function') return null;
  const name = (type as { name?: unknown }).name;
  if (typeof name !== 'string' || name === '') return null;
  // Host tags are strings; internal React types are symbols/objects. Named
  // components start uppercase — anything else is not a user component.
  if (!/^[A-Z]/.test(name)) return null;
  if (name.startsWith('_')) return null;
  return name;
}

/** `fileName:lineNumber` from a fiber, via `_debugSource` or `_debugStack`. */
function debugSourceOf(fiber: FiberLike): string | null {
  const source = fiber._debugSource;
  if (source !== null && source !== undefined && typeof source === 'object') {
    const fileName = source.fileName;
    if (typeof fileName === 'string' && fileName !== '') {
      const line = source.lineNumber;
      return typeof line === 'number' ? `${fileName}:${line}` : fileName;
    }
  }
  const stack = fiber._debugStack;
  if (typeof stack === 'string' && stack !== '') {
    const match = stack.match(/([\w./-]+\.tsx?):(\d+)/);
    if (match !== null) return `${match[1]}:${match[2]}`;
  }
  return null;
}

interface FiberWalk {
  componentChain: string[];
  debugSource: string | null;
}

/** Walks `fiber.return` up to 8 levels collecting named components. */
function walkFiber(el: Element): FiberWalk {
  const chain: string[] = [];
  let debugSource: string | null = null;
  let fiber: FiberLike | null = findFiber(el);
  let level = 0;
  while (fiber !== null && fiber !== undefined && level < MAX_FIBER_LEVELS) {
    if (debugSource === null) debugSource = debugSourceOf(fiber);
    const name = componentNameOfType(fiber.type);
    if (name !== null && chain[chain.length - 1] !== name) chain.push(name);
    fiber = fiber.return ?? null;
    level += 1;
  }
  return { componentChain: chain, debugSource };
}

/**
 * Identifies an element: stable selector, tag, React component ancestry
 * (Fiber introspection, dev builds only), classes, test id, text snippet.
 */
export function inspectElement(el: Element): ElementIdentity {
  const { componentChain, debugSource } = walkFiber(el);
  return {
    selector: buildSelector(el),
    tagName: el.tagName.toLowerCase(),
    componentName: componentChain[0] ?? null,
    componentChain,
    debugSource,
    classes: Array.from(el.classList),
    testId: el.getAttribute('data-testid'),
    textSnippet: textSnippetOf(el),
  };
}

/** Viewport rect of `el`, rounded to one decimal. */
export function getViewportRect(el: Element): Rect {
  const rect = el.getBoundingClientRect();
  return {
    x: round1(rect.x),
    y: round1(rect.y),
    width: round1(rect.width),
    height: round1(rect.height),
  };
}

/** True when `el` reads as a semantic container worth promoting to. */
function isSemanticContainer(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'a') return true;
  if (el.getAttribute('role') === 'button') return true;
  if (el.getAttribute('data-testid') !== null) return true;
  return semanticClass(el) !== null;
}

/** Viewport area of `doc` (falls back to the 402×874 phone when unknown). */
function viewportArea(doc: Document): number {
  const root = doc.documentElement;
  const width = root?.clientWidth || doc.defaultView?.innerWidth || 402;
  const height = root?.clientHeight || doc.defaultView?.innerHeight || 874;
  return width * height;
}

/**
 * Promotes a tiny inline node (span/svg/path/img/…) to its nearest semantic
 * ancestor (button, link, role=button, test id, or `bm-*` class) when one is
 * found within 4 levels and covers under 70% of the viewport — so hovering
 * a label inside a card highlights the card, Figma-style. Anything else is
 * returned unchanged.
 */
export function promoteSemanticTarget(el: Element, doc: Document): Element {
  if (!TINY_INLINE_TAGS.has(el.tagName.toLowerCase())) return el;
  const maxArea = viewportArea(doc) * 0.7;
  let ancestor = el.parentElement;
  let level = 0;
  while (ancestor !== null && level < 4) {
    if (isSemanticContainer(ancestor)) {
      const rect = ancestor.getBoundingClientRect();
      if (rect.width * rect.height < maxArea) return ancestor;
    }
    ancestor = ancestor.parentElement;
    level += 1;
  }
  return el;
}

/**
 * Resolves an element identity back to a live element in `doc`. Tries the
 * recorded selector first, then falls back to the test id, then to the
 * first element carrying the semantic class. Returns null when not found
 * (the route changed under the draft, or preview is stale).
 */
export function findElementByIdentity(doc: Document, identity: ElementIdentity): Element | null {
  const tryQuery = (selector: string): Element | null => {
    try {
      return doc.querySelector(selector);
    } catch {
      return null;
    }
  };
  const bySelector = tryQuery(identity.selector);
  if (bySelector !== null) return bySelector;
  if (identity.testId !== null && identity.testId !== '') {
    const byTestId = tryQuery(`[data-testid="${escapeAttrValue(identity.testId)}"]`);
    if (byTestId !== null) return byTestId;
  }
  const bmClass = identity.classes.find((cls) => cls.startsWith('bm-'));
  if (bmClass !== undefined) return tryQuery(`.${escapeIdent(bmClass)}`);
  return null;
}

/** Stashes the element's current inline value for `attr` (first write wins). */
function stashOriginal(el: Element, css: string, attr: string): void {
  if (el.getAttribute(attr) !== null) return;
  const style = (el as HTMLElement).style;
  el.setAttribute(attr, style?.getPropertyValue(css) ?? '');
}

/** Marks `el` as preview-touched and stashes originals for `cssProps`. */
function markPreview(el: Element, cssProps: string[]): void {
  el.setAttribute(PREVIEW_MARKER, '1');
  for (const css of cssProps) {
    const entry = PREVIEW_PROPS.find((p) => p.css === css);
    if (entry !== undefined) stashOriginal(el, entry.css, entry.attr);
  }
}

/** Restores one stashed preview property on `el` (no-op when unstashed). */
function restorePreviewProp(el: Element, css: string, attr: string): void {
  const orig = el.getAttribute(attr);
  if (orig === null) return;
  const style = (el as HTMLElement).style;
  if (style !== undefined && style !== null) {
    // Remove first: a preview may have set the property `!important`
    // (transition/display), which a plain `setProperty` cannot override.
    style.removeProperty(css);
    if (orig !== '') style.setProperty(css, orig);
  }
  el.removeAttribute(attr);
}

/**
 * Applies a move/resize preview to the edit's target in `doc`:
 * `transform: translate(dx, dy)` and width/height when resized.
 * Transitions are disabled (`transition: none !important`)
 * so drags track the pointer 1:1 with no lag or rubber-banding. A zero
 * resize delta restores any previously previewed width/height. Original
 * inline styles are stashed in `data-bm-rev-orig-*` attributes so
 * `clearAllPreviews` can restore them exactly. When `directEl` is given
 * and still connected (an active drag), it is used directly instead of
 * re-resolving the identity on every frame. No-op when the target is
 * not in the document.
 */
export function applyEditPreview(doc: Document, edit: LayoutEdit, directEl?: Element | null): void {
  const el = directEl && directEl.isConnected ? directEl : findElementByIdentity(doc, edit.target);
  if (el === null) return;
  const style = (el as HTMLElement).style;
  if (style === undefined || style === null) return;
  markPreview(el, ['transform', 'transition']);
  style.setProperty('transition', 'none', 'important');
  style.setProperty('transform', `translate(${edit.dx}px, ${edit.dy}px)`);
  if (edit.dw !== 0) {
    markPreview(el, ['width']);
    style.setProperty('width', `${Math.max(0, edit.before.width + edit.dw)}px`);
  } else {
    restorePreviewProp(el, 'width', 'data-bm-rev-orig-width');
  }
  if (edit.dh !== 0) {
    markPreview(el, ['height']);
    style.setProperty('height', `${Math.max(0, edit.before.height + edit.dh)}px`);
  } else {
    restorePreviewProp(el, 'height', 'data-bm-rev-orig-height');
  }
}

/**
 * Applies a delete preview: hides the mark's target completely
 * (`display: none !important`) so the removed component is gone from the
 * preview UI. The original inline `display` is stashed in
 * `data-bm-rev-orig-display`, so `clearAllPreviews` restores it exactly
 * when the removal is undone or review mode exits. No-op when the target
 * is not in the document.
 */
export function applyDeletePreview(doc: Document, del: DeleteMark): void {
  const el = findElementByIdentity(doc, del.target);
  if (el === null) return;
  const style = (el as HTMLElement).style;
  if (style === undefined || style === null) return;
  markPreview(el, ['display']);
  style.setProperty('display', 'none', 'important');
}

/**
 * Restores one preview-touched element to its original inline styles and
 * removes its stash/marker attributes. Safe on unmarked elements.
 */
export function clearElementPreview(el: Element): void {
  for (const { css, attr } of PREVIEW_PROPS) {
    restorePreviewProp(el, css, attr);
  }
  el.removeAttribute(PREVIEW_MARKER);
}

/**
 * Restores every preview-touched element in `doc` to its original inline
 * styles and removes the stash/marker attributes. Safe to call repeatedly.
 */
export function clearAllPreviews(doc: Document): void {
  let marked: NodeListOf<Element>;
  try {
    marked = doc.querySelectorAll(`[${PREVIEW_MARKER}]`);
  } catch {
    return;
  }
  for (const el of Array.from(marked)) {
    clearElementPreview(el);
  }
}

/**
 * Reconciles previews in `doc` with the active `edits`/`deletes` (already
 * filtered to the current route by the caller) WITHOUT clearing elements
 * that stay previewed: only stale marks (removed/reset edits or deletes)
 * are restored, and active targets are updated in place. A just-dropped
 * drag therefore stays locked at its position instead of teleporting back
 * to the origin and jumping back. Safe to call repeatedly.
 */
export function reconcilePreviews(doc: Document, edits: LayoutEdit[], deletes: DeleteMark[]): void {
  const active = new Set<Element>();
  for (const edit of edits) {
    const el = findElementByIdentity(doc, edit.target);
    if (el !== null) active.add(el);
  }
  for (const del of deletes) {
    const el = findElementByIdentity(doc, del.target);
    if (el !== null) active.add(el);
  }
  try {
    const marked = doc.querySelectorAll(`[${PREVIEW_MARKER}]`);
    for (const el of Array.from(marked)) {
      if (!active.has(el)) clearElementPreview(el);
    }
  } catch {
    // Static selector cannot fail in practice; applying below still runs.
  }
  for (const edit of edits) {
    applyEditPreview(doc, edit);
  }
  for (const del of deletes) {
    applyDeletePreview(doc, del);
  }
}

/** Signed delta label, e.g. `+12` / `-8` / `0`. */
function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

/** Draws one dashed rect (optionally filled) on the annotation canvas. */
function strokeRect(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  stroke: string,
  fill?: string,
): void {
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = stroke;
  if (fill !== undefined) {
    ctx.fillStyle = fill;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

/** Draws a filled text badge above `rect` (clamped inside the canvas). */
function drawBadge(ctx: CanvasRenderingContext2D, rect: Rect, text: string, bg: string): void {
  ctx.save();
  ctx.font = '600 11px system-ui, sans-serif';
  const width = ctx.measureText(text).width + 12;
  const x = Math.min(Math.max(0, rect.x), 402 - width);
  const y = rect.y >= 20 ? rect.y - 20 : rect.y + rect.height + 4;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, width, 16, 4);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 6, y + 8.5);
  ctx.restore();
}

/** Badge text for an added shape, e.g. `ADD PILL · Filter`. */
export function additionBadgeText(shape: AddedShape): string {
  const base = `ADD ${ADDITION_SHAPE_LABELS[shape.shape]}`;
  const label = shape.label.trim();
  return label === '' ? base : `${base} · ${label}`;
}

/** Draws one added basic shape (dashed teal wireframe) plus its badge. */
function drawAdditionShape(ctx: CanvasRenderingContext2D, shape: AddedShape): void {
  const { x, y, width, height } = shape.rect;
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = ADDITION_STROKE;
  ctx.fillStyle = ADDITION_FILL;
  ctx.beginPath();
  if (shape.shape === 'circle') {
    ctx.ellipse(
      x + width / 2,
      y + height / 2,
      Math.max(0, width / 2),
      Math.max(0, height / 2),
      0,
      0,
      Math.PI * 2,
    );
  } else if (shape.shape === 'pill') {
    ctx.roundRect(x, y, width, height, Math.min(height / 2, 999));
  } else if (shape.shape === 'box') {
    ctx.roundRect(x, y, width, height, 12);
  } else {
    ctx.roundRect(x, y, width, height, 6);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  if (shape.shape === 'text') {
    ctx.save();
    ctx.fillStyle = ADDITION_STROKE;
    const barGap = 6;
    const barHeight = 5;
    const maxBars = Math.max(1, Math.floor((height - 8 + barGap) / (barHeight + barGap)));
    for (let i = 0; i < maxBars; i += 1) {
      const barWidth = (width - 24) * (i === maxBars - 1 && maxBars > 1 ? 0.55 : 1);
      ctx.fillRect(x + 12, y + 8 + i * (barHeight + barGap), Math.max(8, barWidth), barHeight);
    }
    ctx.restore();
  }
  drawBadge(ctx, shape.rect, additionBadgeText(shape), ADDITION_STROKE);
}

/** Zero-dependency fallback backdrop: labelled wireframe of the route. */
function drawWireframeBackdrop(
  ctx: CanvasRenderingContext2D,
  overlays: {
    edits: LayoutEdit[];
    deletes: DeleteMark[];
    pins: ReviewPin[];
    additions?: AddedShape[];
    route: string;
  },
): void {
  ctx.fillStyle = '#f7f3ec';
  ctx.fillRect(0, 0, 402, 874);
  ctx.fillStyle = '#1c2530';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText(overlays.route, 16, 64);
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#5b6672';
  ctx.fillText('Annotated review (no screenshot available)', 16, 84);
  for (const edit of overlays.edits) {
    if (edit.route === overlays.route) strokeRect(ctx, edit.before, '#9aa5b1');
  }
  for (const del of overlays.deletes) {
    if (del.route === overlays.route) strokeRect(ctx, del.rect, '#dc2626');
  }
}

/**
 * Loads an image from a data URL; resolves null on any failure. Bounded by a
 * 3000ms timeout so a stalled or malformed decode can never hang
 * `renderAnnotatedCanvas` (and with it feedback submission).
 */
function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const img = new Image();
      timer = setTimeout(() => resolve(null), 3000);
      img.onload = () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(null);
      };
      img.src = dataUrl;
    } catch {
      if (timer !== undefined) clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * Composites the annotated review PNG (402×874): the clean `before`
 * screenshot (or a labelled wireframe fallback), dashed blue move/resize
 * boxes with arrows and delta badges, red REMOVE boxes for deletions, and
 * numbered category-coloured pin markers for the route.
 */
export async function renderAnnotatedCanvas(
  beforeDataUrl: string | null,
  overlays: {
    edits: LayoutEdit[];
    deletes: DeleteMark[];
    pins: ReviewPin[];
    additions?: AddedShape[];
    route: string;
  },
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = 402;
  canvas.height = 874;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return canvas.toDataURL('image/png');

  const before = beforeDataUrl !== null ? await loadImage(beforeDataUrl) : null;
  if (before !== null) ctx.drawImage(before, 0, 0, 402, 874);
  else drawWireframeBackdrop(ctx, overlays);

  for (const edit of overlays.edits) {
    if (edit.route !== overlays.route) continue;
    strokeRect(ctx, edit.before, '#2f6fed', 'rgb(47 111 237 / 0.06)');
    strokeRect(ctx, edit.after, '#2f6fed', 'rgb(47 111 237 / 0.14)');
    const fromX = edit.before.x + edit.before.width / 2;
    const fromY = edit.before.y + edit.before.height / 2;
    const toX = edit.after.x + edit.after.width / 2;
    const toY = edit.after.y + edit.after.height / 2;
    ctx.save();
    ctx.strokeStyle = '#2f6fed';
    ctx.fillStyle = '#2f6fed';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(fromX, fromY);
    ctx.lineTo(toX, toY);
    ctx.stroke();
    const angle = Math.atan2(toY - fromY, toX - fromX);
    ctx.beginPath();
    ctx.moveTo(toX, toY);
    ctx.lineTo(toX - 9 * Math.cos(angle - 0.45), toY - 9 * Math.sin(angle - 0.45));
    ctx.lineTo(toX - 9 * Math.cos(angle + 0.45), toY - 9 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawBadge(
      ctx,
      edit.after,
      `dx:${signed(edit.dx)} dy:${signed(edit.dy)} dw:${signed(edit.dw)} dh:${signed(edit.dh)}`,
      '#2f6fed',
    );
  }

  for (const del of overlays.deletes) {
    if (del.route !== overlays.route) continue;
    strokeRect(ctx, del.rect, '#dc2626', 'rgb(220 38 38 / 0.14)');
    ctx.save();
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(del.rect.x, del.rect.y + del.rect.height / 2);
    ctx.lineTo(del.rect.x + del.rect.width, del.rect.y + del.rect.height / 2);
    ctx.stroke();
    ctx.restore();
    drawBadge(ctx, del.rect, 'REMOVE', '#dc2626');
  }

  for (const addition of overlays.additions ?? []) {
    if (addition.route !== overlays.route) continue;
    drawAdditionShape(ctx, addition);
  }

  for (const pin of overlays.pins) {
    if (pin.route !== overlays.route) continue;
    ctx.save();
    ctx.fillStyle = PIN_COLORS[pin.category];
    ctx.beginPath();
    ctx.arc(pin.x, pin.y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${pin.number}`, pin.x, pin.y + 0.5);
    ctx.restore();
  }

  return canvas.toDataURL('image/png');
}
