import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OtpBoxes } from './OtpBoxes';

beforeEach(() => {
  vi.useFakeTimers();
});

function input(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>('驗證碼');
}

describe('OtpBoxes', () => {
  it('renders six boxes', () => {
    const { container } = render(<OtpBoxes onComplete={vi.fn()} />);
    expect(container.querySelectorAll('.otp')).toHaveLength(6);
  });

  it('completes 450 ms after the sixth digit, not at 449', () => {
    const onComplete = vi.fn();
    render(<OtpBoxes onComplete={onComplete} />);
    fireEvent.change(input(), { target: { value: '123456' } });

    void act(() => vi.advanceTimersByTime(449));
    expect(onComplete).not.toHaveBeenCalled();
    void act(() => vi.advanceTimersByTime(1));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('cancels completion when a digit is deleted before the delay', () => {
    const onComplete = vi.fn();
    render(<OtpBoxes onComplete={onComplete} />);
    fireEvent.change(input(), { target: { value: '123456' } });
    void act(() => vi.advanceTimersByTime(300));
    fireEvent.change(input(), { target: { value: '12345' } });
    void act(() => vi.advanceTimersByTime(1000));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('fills every box from a pasted code and completes exactly once', () => {
    const onComplete = vi.fn();
    const { container } = render(<OtpBoxes onComplete={onComplete} />);

    fireEvent.paste(input(), {
      clipboardData: { getData: () => '123456' },
    });
    void act(() => vi.advanceTimersByTime(450));

    expect([...container.querySelectorAll('.otp')].map((box) => box.textContent).join('')).toBe(
      '123456',
    );
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('moves back on backspace', () => {
    render(<OtpBoxes onComplete={vi.fn()} />);
    fireEvent.change(input(), { target: { value: '1234' } });
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(input().value).toBe('123');
  });
});
