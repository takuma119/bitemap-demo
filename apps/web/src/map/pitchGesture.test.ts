import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DESKTOP_PITCH_DEG_PER_PX, attachDesktopPitchGesture } from './pitchGesture';

interface FakeMapState {
  pitch: number;
  setPitchCalls: number[];
  container: HTMLElement;
  canvasContainer: HTMLElement;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = '';
});

interface FakeMapOptions {
  pitch?: number;
  maxPitch?: number;
  /** Omit `getMaxPitch` entirely (the fallback-ceiling path). */
  omitMaxPitch?: boolean;
  /** `getCanvasContainer` returns undefined (the getContainer fallback). */
  omitCanvasContainer?: boolean;
}

function makeFakeMap(opts: FakeMapOptions = {}) {
  const container = document.createElement('div');
  const canvasContainer = document.createElement('div');
  document.body.append(container, canvasContainer);
  const state: FakeMapState = {
    pitch: opts.pitch ?? 20,
    setPitchCalls: [],
    container,
    canvasContainer,
  };
  const fake: Record<string, unknown> = {
    getContainer: () => container,
    getCanvasContainer: () => (opts.omitCanvasContainer === true ? undefined : canvasContainer),
    getPitch: () => state.pitch,
    setPitch: (next: number) => {
      state.pitch = next;
      state.setPitchCalls.push(next);
    },
  };
  if (opts.omitMaxPitch !== true) {
    fake.getMaxPitch = () => opts.maxPitch ?? 60;
  }
  return { state, map: fake as unknown as MapLibreMap };
}

function attach(map: MapLibreMap, opts: Parameters<typeof attachDesktopPitchGesture>[1]) {
  const cleanup = attachDesktopPitchGesture(map, opts);
  cleanups.push(cleanup);
  return cleanup;
}

function mouseDown(
  target: HTMLElement,
  init: { button: number; ctrlKey?: boolean; clientY: number },
): MouseEvent {
  const event = new MouseEvent('mousedown', {
    bubbles: true,
    cancelable: true,
    button: init.button,
    ctrlKey: init.ctrlKey ?? false,
    clientY: init.clientY,
  });
  target.dispatchEvent(event);
  return event;
}

function mouseMove(clientY: number): void {
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientY }));
}

function mouseUp(): void {
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
}

function blur(): void {
  window.dispatchEvent(new Event('blur'));
}

function contextMenu(target: HTMLElement): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** A right-drag from `fromY` to `toY` on the canvas container, then release. */
function rightDrag(state: FakeMapState, fromY: number, toY: number): void {
  mouseDown(state.canvasContainer, { button: 2, clientY: fromY });
  mouseMove(toY);
  mouseUp();
}

describe('DESKTOP_PITCH_DEG_PER_PX', () => {
  it('is 0.5 degrees per pixel', () => {
    expect(DESKTOP_PITCH_DEG_PER_PX).toBe(0.5);
  });
});

describe('attachDesktopPitchGesture drag direction', () => {
  it('dragging UP increases pitch toward 3D', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    rightDrag(state, 200, 160);
    // 40 px up * 0.5 deg/px = +20 deg.
    expect(state.pitch).toBe(40);
  });

  it('dragging DOWN decreases pitch toward 2D', () => {
    const { state, map } = makeFakeMap({ pitch: 40 });
    attach(map, { enabled: () => true });
    rightDrag(state, 200, 240);
    expect(state.pitch).toBe(20);
  });

  it('accumulates from the current pitch across sequential moves', () => {
    const { state, map } = makeFakeMap({ pitch: 30 });
    attach(map, { enabled: () => true });
    mouseDown(state.canvasContainer, { button: 2, clientY: 300 });
    mouseMove(280);
    expect(state.pitch).toBe(40);
    mouseMove(260);
    expect(state.pitch).toBe(50);
    mouseMove(290);
    expect(state.pitch).toBe(35);
    mouseUp();
  });

  it('matches clamp(start - dy * degPerPx) across pitch and drag sweeps', () => {
    for (const startPitch of [0, 10, 30, 59, 60]) {
      for (const dy of [-240, -40, -1, 0, 1, 40, 240]) {
        const { state, map } = makeFakeMap({ pitch: startPitch });
        const cleanup = attachDesktopPitchGesture(map, { enabled: () => true });
        rightDrag(state, 500, 500 + dy);
        const expected = Math.max(0, Math.min(60, startPitch - dy * DESKTOP_PITCH_DEG_PER_PX));
        expect(state.pitch).toBe(expected);
        expect(state.pitch).toBeGreaterThanOrEqual(0);
        expect(state.pitch).toBeLessThanOrEqual(60);
        cleanup();
      }
    }
  });
});

describe('attachDesktopPitchGesture clamping', () => {
  it('clamps at the map max pitch', () => {
    const { state, map } = makeFakeMap({ pitch: 55, maxPitch: 60 });
    attach(map, { enabled: () => true });
    rightDrag(state, 200, 0);
    expect(state.pitch).toBe(60);
    expect(Math.max(...state.setPitchCalls)).toBeLessThanOrEqual(60);
  });

  it('clamps at 0', () => {
    const { state, map } = makeFakeMap({ pitch: 5 });
    attach(map, { enabled: () => true });
    rightDrag(state, 0, 400);
    expect(state.pitch).toBe(0);
    expect(Math.min(...state.setPitchCalls)).toBeGreaterThanOrEqual(0);
  });

  it('falls back to a 60 degree ceiling when getMaxPitch is absent', () => {
    const { state, map } = makeFakeMap({ pitch: 50, omitMaxPitch: true });
    attach(map, { enabled: () => true });
    rightDrag(state, 300, 100);
    expect(state.pitch).toBe(60);
  });

  it('honours a custom max pitch below 60', () => {
    const { state, map } = makeFakeMap({ pitch: 40, maxPitch: 45 });
    attach(map, { enabled: () => true });
    rightDrag(state, 300, 100);
    expect(state.pitch).toBe(45);
  });
});

describe('attachDesktopPitchGesture activation', () => {
  it('Ctrl+left-drag pitches like a right-drag', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    mouseDown(state.canvasContainer, { button: 0, ctrlKey: true, clientY: 200 });
    mouseMove(160);
    mouseUp();
    expect(state.pitch).toBe(40);
  });

  it('a plain left-drag is ignored (no preventDefault, no pitch, no callbacks)', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchStart = vi.fn();
    const onPitchEnd = vi.fn();
    attach(map, { enabled: () => true, onPitchStart, onPitchEnd });
    const down = mouseDown(state.canvasContainer, { button: 0, clientY: 200 });
    mouseMove(100);
    mouseUp();
    expect(down.defaultPrevented).toBe(false);
    expect(state.setPitchCalls).toEqual([]);
    expect(state.pitch).toBe(20);
    expect(onPitchStart).not.toHaveBeenCalled();
    expect(onPitchEnd).not.toHaveBeenCalled();
  });

  it('a middle-button drag is ignored', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    const down = mouseDown(state.canvasContainer, { button: 1, clientY: 200 });
    mouseMove(100);
    mouseUp();
    expect(down.defaultPrevented).toBe(false);
    expect(state.setPitchCalls).toEqual([]);
  });

  it('prevents the default on activated mousedowns only', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    expect(mouseDown(state.canvasContainer, { button: 2, clientY: 10 }).defaultPrevented).toBe(
      true,
    );
    mouseUp();
    expect(
      mouseDown(state.canvasContainer, { button: 0, ctrlKey: true, clientY: 10 }).defaultPrevented,
    ).toBe(true);
    mouseUp();
    expect(mouseDown(state.canvasContainer, { button: 0, clientY: 10 }).defaultPrevented).toBe(
      false,
    );
  });

  it('does nothing while enabled() is false', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchStart = vi.fn();
    attach(map, { enabled: () => false, onPitchStart });
    const down = mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseMove(100);
    mouseUp();
    expect(down.defaultPrevented).toBe(false);
    expect(state.setPitchCalls).toEqual([]);
    expect(onPitchStart).not.toHaveBeenCalled();
  });

  it('listens on the canvas container, not the outer container', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    // A mousedown on the outer container never reaches the gesture.
    mouseDown(state.container, { button: 2, clientY: 200 });
    mouseMove(100);
    mouseUp();
    expect(state.setPitchCalls).toEqual([]);
    // The canvas container activates it.
    rightDrag(state, 200, 160);
    expect(state.pitch).toBe(40);
  });

  it('falls back to getContainer when getCanvasContainer is unavailable', () => {
    const { state, map } = makeFakeMap({ pitch: 20, omitCanvasContainer: true });
    attach(map, { enabled: () => true });
    mouseDown(state.container, { button: 2, clientY: 200 });
    mouseMove(160);
    mouseUp();
    expect(state.pitch).toBe(40);
  });
});

describe('attachDesktopPitchGesture callbacks', () => {
  it('fires onPitchStart once, after the 2px threshold, and onPitchEnd on release', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchStart = vi.fn();
    const onPitchEnd = vi.fn();
    attach(map, { enabled: () => true, onPitchStart, onPitchEnd });
    mouseDown(state.canvasContainer, { button: 2, clientY: 100 });
    mouseMove(101);
    expect(onPitchStart).not.toHaveBeenCalled();
    mouseMove(103);
    expect(onPitchStart).toHaveBeenCalledTimes(1);
    mouseMove(150);
    mouseMove(80);
    expect(onPitchStart).toHaveBeenCalledTimes(1);
    expect(onPitchEnd).not.toHaveBeenCalled();
    mouseUp();
    expect(onPitchEnd).toHaveBeenCalledTimes(1);
    // A second release without a drag does not refire.
    mouseUp();
    expect(onPitchEnd).toHaveBeenCalledTimes(1);
  });

  it('does not fire onPitchEnd for a sub-threshold press', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchStart = vi.fn();
    const onPitchEnd = vi.fn();
    attach(map, { enabled: () => true, onPitchStart, onPitchEnd });
    mouseDown(state.canvasContainer, { button: 2, clientY: 100 });
    mouseMove(101);
    mouseUp();
    expect(onPitchStart).not.toHaveBeenCalled();
    expect(onPitchEnd).not.toHaveBeenCalled();
  });

  it('ends the drag on window blur', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchEnd = vi.fn();
    attach(map, { enabled: () => true, onPitchEnd });
    mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseMove(150);
    blur();
    expect(onPitchEnd).toHaveBeenCalledTimes(1);
    const callsAfterBlur = state.setPitchCalls.length;
    mouseMove(0);
    expect(state.setPitchCalls).toHaveLength(callsAfterBlur);
  });

  it('works without the optional callbacks', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    expect(() => rightDrag(state, 200, 100)).not.toThrow();
    expect(state.pitch).toBe(60);
  });
});

describe('attachDesktopPitchGesture contextmenu suppression', () => {
  it('suppresses the contextmenu after a moved right-drag, once', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    rightDrag(state, 200, 150);
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(true);
    // The flag resets on the first suppressed menu.
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(false);
  });

  it('suppresses the contextmenu fired mid-drag, before release', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseMove(150);
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(true);
    mouseUp();
  });

  it('does not suppress the contextmenu after a plain right-click (no move)', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseUp();
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(false);
  });

  it('does not suppress the contextmenu after a Ctrl+left drag', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    mouseDown(state.canvasContainer, { button: 0, ctrlKey: true, clientY: 200 });
    mouseMove(150);
    mouseUp();
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(false);
  });

  it('auto-clears suppression when no contextmenu follows the release', async () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    attach(map, { enabled: () => true });
    rightDrag(state, 200, 150);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(false);
  });
});

describe('attachDesktopPitchGesture cleanup', () => {
  it('removes every listener so later gestures do nothing', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchStart = vi.fn();
    const onPitchEnd = vi.fn();
    const cleanup = attach(map, { enabled: () => true, onPitchStart, onPitchEnd });
    cleanup();
    const down = mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseMove(100);
    mouseUp();
    expect(down.defaultPrevented).toBe(false);
    expect(state.setPitchCalls).toEqual([]);
    expect(state.pitch).toBe(20);
    expect(onPitchStart).not.toHaveBeenCalled();
    expect(onPitchEnd).not.toHaveBeenCalled();
    expect(contextMenu(state.canvasContainer).defaultPrevented).toBe(false);
  });

  it('cleanup mid-drag stops tracking and suppresses nothing further', () => {
    const { state, map } = makeFakeMap({ pitch: 20 });
    const onPitchEnd = vi.fn();
    const cleanup = attach(map, { enabled: () => true, onPitchEnd });
    mouseDown(state.canvasContainer, { button: 2, clientY: 200 });
    mouseMove(150);
    expect(state.pitch).toBe(45);
    cleanup();
    mouseMove(0);
    mouseUp();
    expect(state.pitch).toBe(45);
    expect(onPitchEnd).not.toHaveBeenCalled();
  });

  it('is idempotent', () => {
    const { map } = makeFakeMap({ pitch: 20 });
    const cleanup = attach(map, { enabled: () => true });
    expect(() => {
      cleanup();
      cleanup();
    }).not.toThrow();
  });
});
