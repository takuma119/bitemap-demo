/**
 * Unit tests for the dev review element inspector: identity extraction
 * (including mocked React Fiber), semantic promotion, preview apply/clear
 * restoration, and grid snapping. jsdom has no layout, so rects are stubbed
 * where they matter.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  additionBadgeText,
  applyDeletePreview,
  applyEditPreview,
  clearAllPreviews,
  getViewportRect,
  inspectElement,
  promoteSemanticTarget,
  renderAnnotatedCanvas,
  snapValue,
} from './elementInspector';
import type { AddedShape, DeleteMark, ElementIdentity, LayoutEdit } from './reviewTypes';

function el(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild as HTMLElement;
}

function identityFor(target: HTMLElement): ElementIdentity {
  return inspectElement(target);
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('inspectElement', () => {
  it('prefers data-testid for the selector and reports the snippet', () => {
    const node = el(
      '<div data-testid="place-card" class="bm-card"><span>  Hello   \n world </span></div>',
    );
    document.body.append(node);
    const identity = inspectElement(node);
    expect(identity.selector).toBe('[data-testid="place-card"]');
    expect(identity.testId).toBe('place-card');
    expect(identity.tagName).toBe('div');
    expect(identity.classes).toContain('bm-card');
    expect(identity.textSnippet).toBe('Hello world');
    expect(identity.componentName).toBeNull();
    expect(identity.componentChain).toEqual([]);
    expect(identity.debugSource).toBeNull();
  });

  it('caps the text snippet at 80 chars', () => {
    const node = el(`<div>${'x'.repeat(200)}</div>`);
    document.body.append(node);
    expect(inspectElement(node).textSnippet).toHaveLength(80);
  });

  it('uses #id and semantic bm-* classes before positional paths', () => {
    const byId = el('<section id="hero"></section>');
    const byClass = el('<article class="bm-card other"></article>');
    document.body.append(byId, byClass);
    expect(inspectElement(byId).selector).toBe('#hero');
    expect(inspectElement(byClass).selector).toBe('article.bm-card');
  });

  it('builds a resolvable parent-anchored nth-of-type selector', () => {
    const host = el('<div class="bm-list"><p>one</p><p>target</p><p>three</p></div>');
    document.body.append(host);
    const target = host.children[1] as HTMLElement;
    const identity = inspectElement(target);
    expect(identity.selector).toBe('div.bm-list > p:nth-of-type(2)');
    expect(document.querySelector(identity.selector)).toBe(target);
  });

  it('extracts the React fiber component chain and debug source', () => {
    function MyCard(): null {
      return null;
    }
    function ParentRow(): null {
      return null;
    }
    const node = el('<div class="bm-card">card</div>');
    document.body.append(node);
    const fiber = {
      type: MyCard,
      _debugSource: { fileName: 'src/Card.tsx', lineNumber: 42 },
      return: {
        type: 'div',
        return: {
          type: ParentRow,
          return: { type: null, return: null },
        },
      },
    };
    Object.defineProperty(node, '__reactFiber$test', { value: fiber, configurable: true });
    const identity = inspectElement(node);
    expect(identity.componentChain).toEqual(['MyCard', 'ParentRow']);
    expect(identity.componentName).toBe('MyCard');
    expect(identity.debugSource).toBe('src/Card.tsx:42');
  });

  it('falls back to _debugStack file:line when _debugSource is absent', () => {
    function Widget(): null {
      return null;
    }
    const node = el('<div class="bm-widget">w</div>');
    document.body.append(node);
    Object.defineProperty(node, '__reactFiber$x', {
      value: {
        type: Widget,
        _debugStack: 'at Widget (src/widgets/Widget.tsx:7:3)',
        return: null,
      },
      configurable: true,
    });
    expect(inspectElement(node).debugSource).toBe('src/widgets/Widget.tsx:7');
  });
});

describe('promoteSemanticTarget', () => {
  it('promotes a span inside a bm-* container', () => {
    const card = el('<div class="bm-card"><span>label</span></div>');
    document.body.append(card);
    const span = card.firstElementChild as HTMLElement;
    expect(promoteSemanticTarget(span, document)).toBe(card);
  });

  it('promotes an svg path to the surrounding button', () => {
    const button = el('<button type="button"><svg><path d="M0 0" /></svg></button>');
    document.body.append(button);
    const path = button.querySelector('path');
    if (path === null) throw new Error('fixture path missing');
    expect(promoteSemanticTarget(path, document)).toBe(button);
  });

  it('leaves non-tiny elements and orphan tiny nodes unchanged', () => {
    const wrap = el('<div><span>loose</span><div>plain</div></div>');
    document.body.append(wrap);
    const span = wrap.children[0] as HTMLElement;
    const plain = wrap.children[1] as HTMLElement;
    expect(promoteSemanticTarget(span, document)).toBe(span);
    expect(promoteSemanticTarget(plain, document)).toBe(plain);
  });

  it('does not promote beyond 4 levels', () => {
    const deep = el(
      '<div class="bm-card"><div><div><div><div><span>deep</span></div></div></div></div></div>',
    );
    document.body.append(deep);
    const span = deep.querySelector('span') as HTMLElement;
    expect(promoteSemanticTarget(span, document)).toBe(span);
  });
});

describe('getViewportRect', () => {
  it('rounds every field to one decimal', () => {
    const node = el('<div>x</div>');
    node.getBoundingClientRect = () => ({
      x: 10.26,
      y: 20.24,
      width: 100.05,
      height: 50.55,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      toJSON: () => {},
    });
    expect(getViewportRect(node)).toEqual({ x: 10.3, y: 20.2, width: 100.1, height: 50.6 });
  });
});

describe('previews', () => {
  function editFor(target: HTMLElement): LayoutEdit {
    return {
      id: 'e1',
      route: '/',
      theme: 'light',
      target: identityFor(target),
      before: { x: 10, y: 20, width: 200, height: 80 },
      after: { x: 22, y: 12, width: 210, height: 80 },
      dx: 12,
      dy: -8,
      dw: 10,
      dh: 0,
    };
  }

  it('applies a move/resize preview and restores originals on clear', () => {
    const node = el('<div class="bm-card">card</div>');
    node.style.transform = 'scale(1)';
    document.body.append(node);
    applyEditPreview(document, editFor(node));
    expect(node.style.transform).toBe('translate(12px, -8px)');
    expect(node.style.width).toBe('210px');
    expect(node.style.outline).toBe('');
    expect(node.style.transition).toBe('none');
    expect(node.style.getPropertyPriority('transition')).toBe('important');
    expect(node.getAttribute('data-bm-rev-orig-transform')).toBe('scale(1)');
    expect(node.getAttribute('data-bm-rev-preview')).toBe('1');

    clearAllPreviews(document);
    expect(node.style.transform).toBe('scale(1)');
    expect(node.style.width).toBe('');
    expect(node.style.outline).toBe('');
    expect(node.style.transition).toBe('');
    expect(node.style.getPropertyPriority('transition')).toBe('');
    expect(node.getAttribute('data-bm-rev-orig-transform')).toBeNull();
    expect(node.getAttribute('data-bm-rev-preview')).toBeNull();
  });

  it('does not overwrite stashed originals when applied twice', () => {
    const node = el('<div class="bm-card">card</div>');
    node.style.transform = 'rotate(1deg)';
    document.body.append(node);
    const edit = editFor(node);
    applyEditPreview(document, edit);
    applyEditPreview(document, { ...edit, dx: 99 });
    expect(node.getAttribute('data-bm-rev-orig-transform')).toBe('rotate(1deg)');
    clearAllPreviews(document);
    expect(node.style.transform).toBe('rotate(1deg)');
  });

  it('hides the element on delete preview and restores display on clear', () => {
    const node = el('<div class="bm-card">card</div>');
    node.style.display = 'flex';
    document.body.append(node);
    const del: DeleteMark = {
      id: 'd1',
      route: '/',
      theme: 'light',
      target: identityFor(node),
      rect: { x: 10, y: 20, width: 200, height: 80 },
    };
    applyDeletePreview(document, del);
    expect(node.style.display).toBe('none');
    expect(node.style.getPropertyPriority('display')).toBe('important');
    // Hiding is the whole preview: no dimming/greyscale/strikethrough.
    expect(node.style.opacity).toBe('');
    expect(node.style.filter).toBe('');
    expect(node.style.textDecoration).toBe('');
    expect(node.getAttribute('data-bm-rev-orig-display')).toBe('flex');

    clearAllPreviews(document);
    expect(node.style.display).toBe('flex');
    expect(node.getAttribute('data-bm-rev-orig-display')).toBeNull();
    expect(node.getAttribute('data-bm-rev-preview')).toBeNull();
  });

  it('restores an unset display on clear and keeps the stash on re-apply', () => {
    const node = el('<div class="bm-card">card</div>');
    document.body.append(node);
    const del: DeleteMark = {
      id: 'd1',
      route: '/',
      theme: 'light',
      target: identityFor(node),
      rect: { x: 10, y: 20, width: 200, height: 80 },
    };
    applyDeletePreview(document, del);
    applyDeletePreview(document, del);
    expect(node.style.display).toBe('none');
    expect(node.getAttribute('data-bm-rev-orig-display')).toBe('');
    clearAllPreviews(document);
    expect(node.style.display).toBe('');
  });

  it('is a no-op for targets missing from the document', () => {
    const node = el('<div class="bm-card">gone</div>');
    const edit = editFor(node);
    expect(() => applyEditPreview(document, edit)).not.toThrow();
    expect(() => clearAllPreviews(document)).not.toThrow();
  });
});

describe('renderAnnotatedCanvas additions', () => {
  interface FakeCtx {
    texts: string[];
    fills: string[];
    strokes: string[];
    ellipses: number;
    fillStyle: string;
    strokeStyle: string;
    ctx: CanvasRenderingContext2D;
  }

  /** Installs a recording 2d context (jsdom has no canvas rasteriser). */
  function installFakeCanvas(): FakeCtx {
    const fake: FakeCtx = {
      texts: [],
      fills: [],
      strokes: [],
      ellipses: 0,
      fillStyle: '',
      strokeStyle: '',
      ctx: null as unknown as CanvasRenderingContext2D,
    };
    const ctx = {
      save: () => undefined,
      restore: () => undefined,
      setLineDash: () => undefined,
      fillRect: () => undefined,
      strokeRect: () => undefined,
      beginPath: () => undefined,
      roundRect: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      closePath: () => undefined,
      arc: () => undefined,
      drawImage: () => undefined,
      fill: () => fake.fills.push(fake.fillStyle),
      stroke: () => fake.strokes.push(fake.strokeStyle),
      ellipse: () => {
        fake.ellipses += 1;
      },
      fillText: (text: string) => fake.texts.push(text),
      measureText: (text: string) => ({ width: text.length * 6 }),
      get fillStyle() {
        return fake.fillStyle;
      },
      set fillStyle(value: string) {
        fake.fillStyle = value;
      },
      get strokeStyle() {
        return fake.strokeStyle;
      },
      set strokeStyle(value: string) {
        fake.strokeStyle = value;
      },
    };
    fake.ctx = ctx as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake.ctx);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,fake',
    );
    return fake;
  }

  function shape(overrides: Partial<AddedShape>): AddedShape {
    return {
      id: 'a1',
      route: '/',
      theme: 'light',
      shape: 'box',
      rect: { x: 20, y: 120, width: 160, height: 80 },
      label: '',
      ...overrides,
    };
  }

  it('builds ADD badges with and without a label', () => {
    expect(additionBadgeText(shape({ shape: 'box' }))).toBe('ADD BOX');
    expect(additionBadgeText(shape({ shape: 'pill', label: ' immediate Filter ' }))).toBe(
      'ADD PILL · immediate Filter',
    );
    expect(additionBadgeText(shape({ shape: 'circle' }))).toBe('ADD CIRCLE');
    expect(additionBadgeText(shape({ shape: 'text' }))).toBe('ADD TEXT');
  });

  it('draws route-matching additions in teal and skips other routes', async () => {
    const fake = installFakeCanvas();
    const result = await renderAnnotatedCanvas(null, {
      edits: [],
      deletes: [],
      pins: [],
      additions: [
        shape({ id: 'a1', shape: 'box' }),
        shape({
          id: 'a2',
          shape: 'pill',
          label: 'Filter',
          rect: { x: 20, y: 240, width: 120, height: 36 },
        }),
        shape({ id: 'a3', shape: 'text', route: '/elsewhere' }),
      ],
      route: '/',
    });
    expect(result).toBe('data:image/png;base64,fake');
    expect(fake.texts).toContain('ADD BOX');
    expect(fake.texts).toContain('ADD PILL · Filter');
    expect(fake.strokes).toContain('#0d9488');
    expect(fake.fills).toContain('rgb(13 148 136 / 0.14)');
    expect(fake.ellipses).toBe(0);
  });

  it('draws circles as ellipses', async () => {
    const fake = installFakeCanvas();
    await renderAnnotatedCanvas(null, {
      edits: [],
      deletes: [],
      pins: [],
      additions: [shape({ shape: 'circle', rect: { x: 10, y: 100, width: 48, height: 48 } })],
      route: '/',
    });
    expect(fake.texts).toContain('ADD CIRCLE');
    expect(fake.ellipses).toBe(1);
  });
});

describe('snapValue', () => {
  it('snaps to the 8px grid (Math.round ties) and normalises -0', () => {
    expect(snapValue(0)).toBe(0);
    expect(snapValue(3)).toBe(0);
    expect(snapValue(4)).toBe(8);
    expect(snapValue(12)).toBe(16);
    expect(snapValue(-3)).toBe(0);
    expect(Object.is(snapValue(-3), -0)).toBe(false);
    // Math.round ties toward +Infinity: -1.5 rounds to -1, hence -8.
    expect(snapValue(-12)).toBe(-8);
    expect(snapValue(7, 4)).toBe(8);
    expect(snapValue(7, 0)).toBe(7);
  });
});
