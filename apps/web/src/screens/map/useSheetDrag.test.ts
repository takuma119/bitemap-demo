import { act, renderHook } from '@testing-library/react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  dragOffset,
  isVerticalDragLock,
  sheetDragBounds,
  sheetReleaseDecision,
  useSheetDrag,
  velocityFromSamples,
} from './useSheetDrag';
import type { SheetDragMode, UseSheetDragOptions } from './useSheetDrag';

describe('isVerticalDragLock', () => {
  it('locks past 8 px only when the vertical axis dominates', () => {
    expect(isVerticalDragLock(0, 8)).toBe(false);
    expect(isVerticalDragLock(0, 9)).toBe(true);
    expect(isVerticalDragLock(0, -9)).toBe(true);
    expect(isVerticalDragLock(10, 20)).toBe(true);
    expect(isVerticalDragLock(20, 20)).toBe(false);
    expect(isVerticalDragLock(100, 20)).toBe(false);
    expect(isVerticalDragLock(5, -20)).toBe(true);
  });
});

describe('sheetReleaseDecision: normal (map-home)', () => {
  const decide = (dy: number, dx = 0, velocityY = 0) =>
    sheetReleaseDecision({ mode: 'normal', dy, dx, velocityY });

  it('pulls up past 48 px and snaps back at exactly 48 px', () => {
    expect(decide(-49)).toBe('pull-up');
    expect(decide(-48)).toBe('snap-back');
    expect(decide(-200)).toBe('pull-up');
  });

  it('pulls down past 40 px and snaps back at exactly 40 px', () => {
    expect(decide(41)).toBe('pull-down');
    expect(decide(40)).toBe('snap-back');
    expect(decide(9)).toBe('snap-back');
  });

  it('flicks on velocity past 0.35 px/ms even at short distance', () => {
    expect(decide(-20, 0, -0.8)).toBe('pull-up');
    expect(decide(15, 0, 0.9)).toBe('pull-down');
    expect(decide(-20, 0, -0.35)).toBe('snap-back');
    expect(decide(-20, 0, -0.36)).toBe('pull-up');
    expect(decide(15, 0, -0.9)).toBe('snap-back');
  });

  it('ignores horizontally dominant releases', () => {
    expect(decide(-60, 100)).toBe('snap-back');
    expect(decide(80, -100, 0.9)).toBe('snap-back');
    expect(decide(-60, 60)).toBe('pull-up');
  });
});

describe('sheetReleaseDecision: collapsed', () => {
  const decide = (dy: number, dx = 0, velocityY = 0) =>
    sheetReleaseDecision({ mode: 'collapsed', dy, dx, velocityY });

  it('restores past 32 px up', () => {
    expect(decide(-33)).toBe('pull-up');
    expect(decide(-32)).toBe('snap-back');
  });

  it('stays collapsed on a downward pull', () => {
    expect(decide(80)).toBe('snap-back');
    expect(decide(80, 0, 0.9)).toBe('snap-back');
  });

  it('restores on an upward flick', () => {
    expect(decide(-10, 0, -1)).toBe('pull-up');
    expect(decide(-10, 0, -0.3)).toBe('snap-back');
  });
});

describe('sheetReleaseDecision: expanded (map-half)', () => {
  const decide = (dy: number, dx = 0, velocityY = 0) =>
    sheetReleaseDecision({ mode: 'expanded', dy, dx, velocityY });

  it('pulls down past 56 px', () => {
    expect(decide(57)).toBe('pull-down');
    expect(decide(56)).toBe('snap-back');
  });

  it('never pulls up from expanded', () => {
    expect(decide(-80)).toBe('snap-back');
    expect(decide(-10, 0, -1)).toBe('snap-back');
  });

  it('pulls down on a downward flick', () => {
    expect(decide(10, 0, 0.8)).toBe('pull-down');
  });
});

describe('dragOffset rubber banding', () => {
  it('follows the finger inside the bounds', () => {
    expect(dragOffset(0, -100, sheetDragBounds('normal', 109))).toBe(-100);
    expect(dragOffset(0, 60, sheetDragBounds('normal', 109))).toBe(60);
    expect(dragOffset(109, -109, sheetDragBounds('collapsed', 109))).toBe(0);
  });

  it('damps the overflow past the bounds', () => {
    // Normal up limit -160: 40 px past it moves only 14 px further.
    expect(dragOffset(0, -200, sheetDragBounds('normal', 109))).toBe(-174);
    // Collapsed floor 109: pulling further down damps.
    expect(dragOffset(109, 50, sheetDragBounds('collapsed', 109))).toBeCloseTo(126.5);
    // Expanded ceiling 0: pulling up damps.
    expect(dragOffset(0, -30, sheetDragBounds('expanded', 109))).toBeCloseTo(-10.5);
    // Expanded down limit 240.
    expect(dragOffset(0, 340, sheetDragBounds('expanded', 109))).toBe(275);
  });
});

describe('velocityFromSamples', () => {
  it('averages over the last 100 ms window', () => {
    expect(
      velocityFromSamples([
        { y: 100, t: 0 },
        { y: 60, t: 100 },
      ]),
    ).toBeCloseTo(-0.4);
    expect(
      velocityFromSamples([
        { y: 0, t: 0 },
        { y: 100, t: 50 },
        { y: 100, t: 150 },
      ]),
    ).toBe(0);
    expect(velocityFromSamples([{ y: 5, t: 10 }])).toBe(0);
    expect(velocityFromSamples([])).toBe(0);
    expect(
      velocityFromSamples([
        { y: 0, t: 10 },
        { y: 30, t: 10 },
      ]),
    ).toBe(0);
  });
});

interface FakePointer {
  pointerId: number;
  clientX: number;
  clientY: number;
  button: number;
  currentTarget: {
    setPointerCapture: ReturnType<typeof vi.fn>;
    releasePointerCapture: ReturnType<typeof vi.fn>;
  };
  target: Element;
}

function fakePointer(
  x: number,
  y: number,
  capture?: FakePointer['currentTarget'],
): ReactPointerEvent<HTMLElement> {
  const currentTarget = capture ?? {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
  };
  return {
    pointerId: 7,
    clientX: x,
    clientY: y,
    button: 0,
    currentTarget,
    target: document.createElement('div'),
  } as unknown as ReactPointerEvent<HTMLElement>;
}

function dispatchWindowPointer(
  type: 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
): void {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { pointerId: 7, clientX: x, clientY: y });
  act(() => {
    window.dispatchEvent(event);
  });
}

function setup(
  mode: SheetDragMode,
  extra: { downwardOnly?: boolean; canStartDrag?: () => boolean } = {},
) {
  const onPullUp = vi.fn();
  const onPullDown = vi.fn();
  let nowMs = 0;
  const hook = renderHook(() =>
    useSheetDrag({
      mode,
      onPullUp,
      onPullDown,
      collapsedOffsetPx: 109,
      now: () => nowMs,
      downwardOnly: extra.downwardOnly,
      canStartDrag: extra.canStartDrag === undefined ? undefined : () => extra.canStartDrag!(),
    }),
  );
  const advance = (ms: number) => {
    nowMs += ms;
  };
  const drag = (from: [number, number], ...points: [number, number][]) => {
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(from[0], from[1], capture)));
    for (const [x, y] of points) {
      advance(16);
      act(() => hook.result.current.dragProps.onPointerMove(fakePointer(x, y, capture)));
    }
    advance(16);
    const [lastX, lastY] = points[points.length - 1] ?? from;
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(lastX, lastY, capture)));
    return capture;
  };
  return { hook, onPullUp, onPullDown, advance, drag };
}

describe('useSheetDrag hook', () => {
  it('pulls up past 48 px from normal and clears the offset', () => {
    const { hook, onPullUp, onPullDown, drag } = setup('normal');
    drag([0, 200], [0, 151]);
    expect(onPullUp).toHaveBeenCalledTimes(1);
    expect(onPullDown).not.toHaveBeenCalled();
    expect(hook.result.current.offsetY).toBeNull();
    expect(hook.result.current.isDragging).toBe(false);
  });

  it('tracks the finger live while dragging', () => {
    const { hook } = setup('normal');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 160, capture)));
    expect(hook.result.current.isDragging).toBe(true);
    expect(hook.result.current.offsetY).toBe(-40);
    expect(hook.result.current.style).toEqual({
      transform: 'translateY(-40px)',
    });
    expect(hook.result.current.className).toContain('bm-sheet-dragging');
    expect(capture.setPointerCapture).toHaveBeenCalledWith(7);
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(0, 160, capture)));
    expect(capture.releasePointerCapture).toHaveBeenCalledWith(7);
  });

  it('pulls down past 40 px from normal', () => {
    const { onPullUp, onPullDown, drag } = setup('normal');
    drag([0, 100], [0, 141]);
    expect(onPullDown).toHaveBeenCalledTimes(1);
    expect(onPullUp).not.toHaveBeenCalled();
  });

  it('snaps back from a small drag without firing callbacks', () => {
    const { hook, onPullUp, onPullDown, drag } = setup('normal');
    // 9 px in 32 ms: locked, but below both the distance and flick lines.
    drag([0, 100], [0, 109]);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
    expect(hook.result.current.style).toBeUndefined();
  });

  it('flicks up on velocity with a short distance', () => {
    const onPullUp = vi.fn();
    const onPullDown = vi.fn();
    let nowMs = 0;
    const hook = renderHook(() =>
      useSheetDrag({
        mode: 'normal',
        onPullUp,
        onPullDown,
        now: () => nowMs,
      }),
    );
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 100, capture)));
    nowMs = 10;
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 82, capture)));
    nowMs = 20;
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(0, 76, capture)));
    expect(onPullUp).toHaveBeenCalledTimes(1);
    expect(onPullDown).not.toHaveBeenCalled();
  });

  it('ignores a horizontal drag', () => {
    const { hook, onPullUp, onPullDown } = setup('normal');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 100, capture)));
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(120, 115, capture)));
    expect(hook.result.current.isDragging).toBe(false);
    expect(hook.result.current.offsetY).toBeNull();
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(120, 115, capture)));
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
  });

  it('restores from collapsed past 32 px up, starting at the collapsed offset', () => {
    const { hook, onPullUp, onPullDown } = setup('collapsed');
    expect(hook.result.current.style).toEqual({
      transform: 'translateY(109px)',
    });
    expect(hook.result.current.className).toContain('bm-sheet-collapsed');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 167, capture)));
    expect(hook.result.current.offsetY).toBe(76);
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(0, 167, capture)));
    expect(onPullUp).toHaveBeenCalledTimes(1);
    expect(onPullDown).not.toHaveBeenCalled();
  });

  it('stays collapsed after a downward pull from collapsed', () => {
    const { onPullUp, onPullDown, drag } = setup('collapsed');
    drag([0, 100], [0, 180]);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
  });

  it('pulls down past 56 px from expanded', () => {
    const { onPullDown, drag } = setup('expanded');
    drag([0, 100], [0, 157]);
    expect(onPullDown).toHaveBeenCalledTimes(1);
  });

  it('never locks an upward drag when downwardOnly', () => {
    const { hook, onPullUp, drag } = setup('expanded', { downwardOnly: true });
    drag([0, 200], [0, 120]);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(hook.result.current.offsetY).toBeNull();
  });

  it('does not start when canStartDrag refuses', () => {
    const { hook, onPullDown, drag } = setup('expanded', { canStartDrag: () => false });
    drag([0, 100], [0, 180]);
    expect(onPullDown).not.toHaveBeenCalled();
    expect(hook.result.current.offsetY).toBeNull();
  });

  it('suppresses only the click after a real drag', () => {
    const { hook, drag } = setup('normal');
    drag([0, 200], [0, 140]);
    const prevented = vi.fn();
    const stopped = vi.fn();
    act(() =>
      hook.result.current.onClickCapture({
        preventDefault: prevented,
        stopPropagation: stopped,
      }),
    );
    expect(prevented).toHaveBeenCalledTimes(1);
    expect(stopped).toHaveBeenCalledTimes(1);
    act(() =>
      hook.result.current.onClickCapture({
        preventDefault: prevented,
        stopPropagation: stopped,
      }),
    );
    expect(prevented).toHaveBeenCalledTimes(1);
  });

  it('does not suppress the click after a tap-sized move', () => {
    const { hook, drag } = setup('normal');
    drag([0, 200], [0, 209]);
    const prevented = vi.fn();
    act(() =>
      hook.result.current.onClickCapture({
        preventDefault: prevented,
        stopPropagation: vi.fn(),
      }),
    );
    expect(prevented).not.toHaveBeenCalled();
  });

  it('cancels without deciding on pointercancel', () => {
    const { hook, onPullUp, onPullDown } = setup('normal');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 120, capture)));
    expect(hook.result.current.offsetY).toBe(-80);
    act(() => hook.result.current.dragProps.onPointerCancel(fakePointer(0, 120, capture)));
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
    expect(hook.result.current.offsetY).toBeNull();
  });

  it('tracks a fast swipe on window when the first move leaves the handle', () => {
    const { hook, onPullUp, onPullDown } = setup('normal');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));
    // 120 px up delivered only to window, as when the first move of a fast
    // swipe has already left the slim handle and no capture exists yet.
    dispatchWindowPointer('pointermove', 0, 80);
    expect(hook.result.current.isDragging).toBe(true);
    expect(hook.result.current.offsetY).toBe(-120);
    expect(capture.setPointerCapture).toHaveBeenCalledWith(7);
    dispatchWindowPointer('pointerup', 0, 80);
    expect(onPullUp).toHaveBeenCalledTimes(1);
    expect(onPullDown).not.toHaveBeenCalled();
    expect(capture.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(hook.result.current.offsetY).toBeNull();
    // Window listeners are detached once the drag ends.
    dispatchWindowPointer('pointermove', 0, 80);
    dispatchWindowPointer('pointerup', 0, 80);
    expect(onPullUp).toHaveBeenCalledTimes(1);
  });

  it('applies no transform or classes when disabled (parity)', () => {
    const onPullUp = vi.fn();
    const { result } = renderHook(() =>
      useSheetDrag({ mode: 'collapsed', enabled: false, onPullUp, collapsedOffsetPx: 109 }),
    );
    expect(result.current.style).toBeUndefined();
    expect(result.current.className).toBe('');
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    act(() => result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));
    act(() => result.current.dragProps.onPointerMove(fakePointer(0, 100, capture)));
    expect(result.current.offsetY).toBeNull();
    expect(capture.setPointerCapture).not.toHaveBeenCalled();
  });
});

function renderDrag(mode: SheetDragMode, extra: Partial<UseSheetDragOptions> = {}) {
  const onPullUp = vi.fn();
  const onPullDown = vi.fn();
  let nowMs = 0;
  const hook = renderHook(() =>
    useSheetDrag({
      mode,
      onPullUp,
      onPullDown,
      collapsedOffsetPx: 109,
      now: () => nowMs,
      ...extra,
    }),
  );
  const capture = {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
  };
  const down = (x: number, y: number) => {
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(x, y, capture)));
  };
  const move = (x: number, y: number) => {
    nowMs += 16;
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(x, y, capture)));
  };
  const up = (x: number, y: number) => {
    nowMs += 16;
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(x, y, capture)));
  };
  return { hook, onPullUp, onPullDown, down, move, up };
}

describe('useSheetDrag restOffsetPx / dragBounds', () => {
  it('rests at translateY(310px) and drags from 310 toward 0', () => {
    const { hook, down, move, up } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
    });
    expect(hook.result.current.offsetY).toBeNull();
    expect(hook.result.current.style).toEqual({ transform: 'translateY(310px)' });

    down(0, 400);
    move(0, 320);
    expect(hook.result.current.offsetY).toBe(230);
    expect(hook.result.current.style).toEqual({ transform: 'translateY(230px)' });
    up(0, 320);
    expect(hook.result.current.offsetY).toBeNull();
    // Back at the same rest transform, so a CSS transition continues from
    // the live offset to here with no reverse jump.
    expect(hook.result.current.style).toEqual({ transform: 'translateY(310px)' });
  });

  it('rubber-bands past the dragBounds max', () => {
    const { hook, down, move, up } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
    });
    down(0, 100);
    move(0, 400);
    // Raw 310 + 300 = 610; past the 490 max only 35% of the overflow shows.
    expect(hook.result.current.offsetY).toBeCloseTo(532);
    up(0, 400);
  });

  it('rests at translateY(0px) when restOffsetPx is 0 and still decides on release', () => {
    const { hook, onPullDown, down, move, up } = renderDrag('expanded', {
      restOffsetPx: 0,
      dragBounds: { min: 0, max: 490 },
    });
    expect(hook.result.current.style).toEqual({ transform: 'translateY(0px)' });

    down(0, 100);
    move(0, 200);
    expect(hook.result.current.offsetY).toBe(100);
    up(0, 200);
    expect(onPullDown).toHaveBeenCalledTimes(1);
    expect(hook.result.current.offsetY).toBeNull();
    expect(hook.result.current.style).toEqual({ transform: 'translateY(0px)' });
  });

  it('keeps the undefined rest style when restOffsetPx is omitted', () => {
    const { hook } = renderDrag('normal');
    expect(hook.result.current.style).toBeUndefined();
  });
});

describe('useSheetDrag compensateLockOffset', () => {
  it('starts at the base on the lock frame, then follows 1:1', () => {
    const { hook, onPullUp, down, move, up } = renderDrag('normal', {
      compensateLockOffset: true,
    });
    down(0, 200);
    // dy = -12 locks (past 8 px); the visual offset starts at base + 0
    // instead of jumping to base - 12.
    move(0, 188);
    expect(hook.result.current.isDragging).toBe(true);
    expect(hook.result.current.offsetY).toBe(0);
    expect(hook.result.current.style).toEqual({ transform: 'translateY(0px)' });
    move(0, 178);
    expect(hook.result.current.offsetY).toBe(-10);
    move(0, 148);
    expect(hook.result.current.offsetY).toBe(-40);
    // Release still sees the full 52 px of finger travel (past the 48 px
    // pull-up line), even though the sheet itself only moved 40 px.
    up(0, 148);
    expect(onPullUp).toHaveBeenCalledTimes(1);
  });

  it('combines with restOffsetPx so the half sheet does not jump on lock', () => {
    const { hook, down, move, up } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
      compensateLockOffset: true,
    });
    expect(hook.result.current.style).toEqual({ transform: 'translateY(310px)' });
    down(0, 500);
    move(0, 488);
    expect(hook.result.current.offsetY).toBe(310);
    move(0, 470);
    expect(hook.result.current.offsetY).toBe(292);
    up(0, 470);
    expect(hook.result.current.offsetY).toBeNull();
    expect(hook.result.current.style).toEqual({ transform: 'translateY(310px)' });
  });

  it('keeps the raw lock offset by default', () => {
    const { hook, down, move, up } = renderDrag('normal');
    down(0, 200);
    move(0, 188);
    expect(hook.result.current.offsetY).toBe(-12);
    up(0, 188);
  });
});

describe('useSheetDrag onRelease', () => {
  it('reports the live offset instead of pull-up/pull-down when set', () => {
    const onRelease = vi.fn();
    const { onPullUp, onPullDown, down, move, up } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
      compensateLockOffset: true,
      onRelease,
    });
    down(0, 500);
    move(0, 488);
    move(0, 470);
    up(0, 470);
    expect(onRelease).toHaveBeenCalledTimes(1);
    const info = onRelease.mock.calls[0]?.[0] as {
      currentOffsetY: number;
      dy: number;
      dx: number;
      velocityY: number;
    };
    // Lock compensation: dy=-30 but lockDy=-12, so effective travel is -18
    // from the 310 px rest offset.
    expect(info.currentOffsetY).toBe(292);
    expect(info.dy).toBe(-30);
    expect(info.dx).toBe(0);
    expect(info.velocityY).toBeCloseTo(-30 / 48);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
  });

  it('rubber-bands currentOffsetY past drag bounds on release', () => {
    const onRelease = vi.fn();
    const { down, move, up } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
      onRelease,
    });
    down(0, 100);
    move(0, 400);
    up(0, 400);
    expect(onRelease).toHaveBeenCalledTimes(1);
    const info = onRelease.mock.calls[0]?.[0] as { currentOffsetY: number; dy: number };
    expect(info.currentOffsetY).toBeCloseTo(532);
    expect(info.dy).toBe(300);
  });

  it('does not call onRelease on pointercancel or an unlocked tap', () => {
    const onRelease = vi.fn();
    const { hook, down, move } = renderDrag('normal', {
      restOffsetPx: 310,
      dragBounds: { min: 0, max: 490 },
      onRelease,
    });
    const capture = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    down(0, 500);
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 440, capture)));
    act(() => hook.result.current.dragProps.onPointerCancel(fakePointer(0, 440, capture)));
    expect(onRelease).not.toHaveBeenCalled();

    down(0, 500);
    move(0, 503);
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(0, 503, capture)));
    expect(onRelease).not.toHaveBeenCalled();
  });
});

function setScrollTop(element: HTMLElement, value: number): void {
  Object.defineProperty(element, 'scrollTop', {
    value,
    configurable: true,
    writable: true,
  });
}

function dispatchTouch(
  element: HTMLElement,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
): Event {
  const touch = { identifier: 1, clientX: x, clientY: y };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { touches: [touch], changedTouches: [touch] });
  act(() => {
    element.dispatchEvent(event);
  });
  return event;
}

function renderTouchDrag(initialScrollTop: number) {
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  setScrollTop(scroller, initialScrollTop);
  const scrollRef: { current: HTMLElement | null } = { current: scroller };
  const onRelease = vi.fn();
  const onPullUp = vi.fn();
  const onPullDown = vi.fn();
  let nowMs = 0;
  const hook = renderHook(() =>
    useSheetDrag({
      mode: 'expanded',
      restOffsetPx: 0,
      dragBounds: { min: 0, max: 600 },
      compensateLockOffset: true,
      downwardOnly: true,
      scrollRef,
      onRelease,
      onPullUp,
      onPullDown,
      now: () => nowMs,
    }),
  );
  const touch = (
    type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
    x: number,
    y: number,
  ): Event => {
    nowMs += 16;
    return dispatchTouch(scroller, type, x, y);
  };
  const cleanup = () => {
    hook.unmount();
    scroller.remove();
  };
  return { scroller, hook, onRelease, onPullUp, onPullDown, touch, cleanup };
}

describe('useSheetDrag touch handoff on the scroll container', () => {
  it('pulls the sheet down from scrollTop 0, prevents the native scroll, and releases with the offset', () => {
    const { hook, onRelease, onPullUp, onPullDown, touch, cleanup } = renderTouchDrag(0);
    // A pointer drag may already be active; the touch takeover owns it.
    const capture = { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() };
    act(() => hook.result.current.dragProps.onPointerDown(fakePointer(0, 200, capture)));

    touch('touchstart', 0, 200);
    const firstMove = touch('touchmove', 0, 260);
    expect(firstMove.defaultPrevented).toBe(true);
    expect(hook.result.current.isDragging).toBe(true);
    // Zero jump: the pull origin resets to this frame's clientY.
    expect(hook.result.current.offsetY).toBe(0);

    const secondMove = touch('touchmove', 0, 320);
    expect(secondMove.defaultPrevented).toBe(true);
    expect(hook.result.current.offsetY).toBe(60);
    expect(hook.result.current.style).toEqual({ transform: 'translateY(60px)' });

    // Pointer events no longer fight the touch drag.
    act(() => hook.result.current.dragProps.onPointerMove(fakePointer(0, 100, capture)));
    act(() => hook.result.current.dragProps.onPointerUp(fakePointer(0, 100, capture)));
    expect(hook.result.current.offsetY).toBe(60);
    expect(onRelease).not.toHaveBeenCalled();

    touch('touchend', 0, 320);
    expect(onRelease).toHaveBeenCalledTimes(1);
    const info = onRelease.mock.calls[0]?.[0] as {
      currentOffsetY: number;
      dy: number;
      dx: number;
      velocityY: number;
    };
    expect(info.currentOffsetY).toBe(60);
    expect(info.dy).toBe(60);
    expect(info.dx).toBe(0);
    expect(info.velocityY).toBeGreaterThan(0);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
    expect(hook.result.current.isDragging).toBe(false);
    expect(hook.result.current.offsetY).toBeNull();
    cleanup();
  });

  it('releases a locked downward pull cleanly despite sideways drift (picks swipe)', () => {
    const { hook, onRelease, onPullUp, onPullDown, touch, cleanup } = renderTouchDrag(0);
    touch('touchstart', 100, 200);
    // Horizontal wobble first (as on the picks row): no takeover yet.
    const wobble = touch('touchmove', 180, 240);
    expect(wobble.defaultPrevented).toBe(false);
    expect(hook.result.current.isDragging).toBe(false);
    // Downward travel now dominates from the touch start; the pull locks
    // here, so pre-lock horizontal travel must not count against release.
    const lockMove = touch('touchmove', 185, 300);
    expect(lockMove.defaultPrevented).toBe(true);
    expect(hook.result.current.isDragging).toBe(true);
    expect(hook.result.current.offsetY).toBe(0);
    // Thumb drifts sideways while pulling down (|dx| > |dy| since lock).
    touch('touchmove', 260, 340);
    expect(hook.result.current.offsetY).toBe(40);
    touch('touchend', 260, 340);
    expect(onRelease).toHaveBeenCalledTimes(1);
    const info = onRelease.mock.calls[0]?.[0] as {
      currentOffsetY: number;
      dy: number;
      dx: number;
      velocityY: number;
    };
    expect(info.dy).toBe(40);
    expect(info.dx).toBe(0);
    expect(info.currentOffsetY).toBe(40);
    expect(onPullUp).not.toHaveBeenCalled();
    expect(onPullDown).not.toHaveBeenCalled();
    cleanup();
  });

  it('keeps native scrolling at scrollTop 50 and on an upward swipe at the top', () => {
    const scrolled = renderTouchDrag(50);
    scrolled.touch('touchstart', 0, 200);
    const downMove = scrolled.touch('touchmove', 0, 260);
    expect(downMove.defaultPrevented).toBe(false);
    expect(scrolled.hook.result.current.isDragging).toBe(false);
    expect(scrolled.hook.result.current.offsetY).toBeNull();
    scrolled.touch('touchend', 0, 260);
    expect(scrolled.onRelease).not.toHaveBeenCalled();
    scrolled.cleanup();

    const atTop = renderTouchDrag(0);
    atTop.touch('touchstart', 0, 200);
    const upMove = atTop.touch('touchmove', 0, 140);
    expect(upMove.defaultPrevented).toBe(false);
    expect(atTop.hook.result.current.isDragging).toBe(false);
    expect(atTop.hook.result.current.offsetY).toBeNull();
    atTop.touch('touchend', 0, 140);
    expect(atTop.onRelease).not.toHaveBeenCalled();
    atTop.cleanup();
  });

  it('takes over mid-gesture after scrolling back to the top and reversing downward', () => {
    const { scroller, hook, onRelease, touch, cleanup } = renderTouchDrag(50);
    touch('touchstart', 0, 300);
    const scrollMove = touch('touchmove', 0, 200);
    expect(scrollMove.defaultPrevented).toBe(false);
    expect(hook.result.current.isDragging).toBe(false);

    setScrollTop(scroller, 0);
    const reverseMove = touch('touchmove', 0, 220);
    expect(reverseMove.defaultPrevented).toBe(true);
    expect(hook.result.current.isDragging).toBe(true);
    expect(hook.result.current.offsetY).toBe(0);

    touch('touchmove', 0, 280);
    expect(hook.result.current.offsetY).toBe(60);
    touch('touchend', 0, 280);
    expect(onRelease).toHaveBeenCalledTimes(1);
    const info = onRelease.mock.calls[0]?.[0] as { currentOffsetY: number; dy: number };
    expect(info.currentOffsetY).toBe(60);
    expect(info.dy).toBe(60);
    cleanup();
  });

  it('snaps back without releasing on touchcancel', () => {
    const { hook, onRelease, touch, cleanup } = renderTouchDrag(0);
    touch('touchstart', 0, 200);
    touch('touchmove', 0, 260);
    touch('touchmove', 0, 320);
    expect(hook.result.current.offsetY).toBe(60);
    touch('touchcancel', 0, 320);
    expect(onRelease).not.toHaveBeenCalled();
    expect(hook.result.current.isDragging).toBe(false);
    expect(hook.result.current.offsetY).toBeNull();
    cleanup();
  });
});
