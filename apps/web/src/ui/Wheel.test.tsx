import { act, fireEvent, render } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Wheel, type WheelColumn } from './Wheel';

const scrollToSpy = vi.fn();

function items(count = 10): string[] {
  return Array.from({ length: count }, (_, index) => `item-${index}`);
}

function column(overrides: Partial<WheelColumn> = {}): WheelColumn {
  return { items: items(), ...overrides };
}

function wheel(columns: WheelColumn[], value: number[], onChange: (next: number[]) => void) {
  return render(<Wheel columns={columns} value={value} onChange={onChange} />);
}

function col(container: HTMLElement, index = 0): HTMLDivElement {
  return container.querySelectorAll<HTMLDivElement>('.wh-col')[index]!;
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollTo', {
    configurable: true,
    writable: true,
    value: scrollToSpy,
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  scrollToSpy.mockClear();
});

describe('Wheel', () => {
  it('mounts at value x 36 without calling onChange', () => {
    const onChange = vi.fn();
    const { container } = wheel([column()], [3], onChange);
    expect(col(container).scrollTop).toBe(108);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('settles 70 ms after scrolling and marks the row', () => {
    const onChange = vi.fn();
    const { container } = wheel([column()], [3], onChange);
    const columnEl = col(container);
    columnEl.scrollTop = 180;
    fireEvent.scroll(columnEl);

    void act(() => vi.advanceTimersByTime(69));
    expect(onChange).not.toHaveBeenCalled();
    void act(() => vi.advanceTimersByTime(1));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([5]);
    expect(columnEl.querySelector('[data-i="5"]')!.classList.contains('on')).toBe(true);
  });

  it('restarts the settle timer on every scroll event', () => {
    const onChange = vi.fn();
    const { container } = wheel([column()], [3], onChange);
    const columnEl = col(container);
    columnEl.scrollTop = 180;
    for (let i = 0; i < 10; i += 1) {
      fireEvent.scroll(columnEl);
      if (i < 9) void act(() => vi.advanceTimersByTime(30));
    }
    void act(() => vi.advanceTimersByTime(69));
    expect(onChange).not.toHaveBeenCalled();
    void act(() => vi.advanceTimersByTime(1));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('rounds at the midpoint boundaries', () => {
    const onChange = vi.fn();
    const { container } = wheel([column()], [0], onChange);
    const columnEl = col(container);

    columnEl.scrollTop = 197;
    fireEvent.scroll(columnEl);
    void act(() => vi.advanceTimersByTime(70));
    expect(onChange).toHaveBeenLastCalledWith([5]);

    columnEl.scrollTop = 199;
    fireEvent.scroll(columnEl);
    void act(() => vi.advanceTimersByTime(70));
    expect(onChange).toHaveBeenLastCalledWith([6]);
  });

  it('clamps past the end and stays quiet when the index does not change', () => {
    const onChange = vi.fn();
    const { container } = wheel([column({ items: items(8) })], [0], onChange);
    const columnEl = col(container);

    columnEl.scrollTop = 10_000;
    fireEvent.scroll(columnEl);
    void act(() => vi.advanceTimersByTime(70));
    expect(onChange).toHaveBeenCalledWith([7]);

    columnEl.scrollTop = 10_000;
    fireEvent.scroll(columnEl);
    void act(() => vi.advanceTimersByTime(70));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('scrolls smoothly when a row is tapped', () => {
    const { container } = wheel([column()], [3], vi.fn());
    fireEvent.click(container.querySelector('[data-i="7"]')!);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 252, behavior: 'smooth' });
  });

  it('clears a pending settle on unmount', () => {
    const onChange = vi.fn();
    const { container, unmount } = wheel([column()], [3], onChange);
    const columnEl = col(container);
    columnEl.scrollTop = 180;
    fireEvent.scroll(columnEl);
    unmount();
    void act(() => vi.advanceTimersByTime(200));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('marks the 3-row variant', () => {
    const { container } = render(
      <Wheel columns={[column()]} value={[0]} onChange={vi.fn()} rows={3} />,
    );
    expect(container.querySelector('.wheel')!.classList.contains('c3')).toBe(true);
  });

  it('emits the full array when the second column settles', () => {
    const onChange = vi.fn();
    const { container } = wheel([column(), column()], [0, 0], onChange);
    const second = col(container, 1);
    second.scrollTop = 108;
    fireEvent.scroll(second);
    void act(() => vi.advanceTimersByTime(70));
    expect(onChange).toHaveBeenCalledWith([0, 3]);
  });
});
