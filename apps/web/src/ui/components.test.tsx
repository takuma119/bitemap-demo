import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Bang } from './Content';
import { ChipGroup, Toggle } from './Controls';

describe('ChipGroup', () => {
  const options = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ];

  it('single-select emits the value', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ChipGroup options={options} value="a" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(onChange).toHaveBeenCalledWith('b');

    rerender(<ChipGroup options={options} value="b" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'B' })).toHaveClass('on');
    expect(screen.getByRole('button', { name: 'A' })).not.toHaveClass('on');
  });

  it('multi-select toggles an array', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ChipGroup options={options} value={['a']} onChange={onChange} multiple />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);

    rerender(<ChipGroup options={options} value={['a', 'b']} onChange={onChange} multiple />);
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
  });
});

function ToggleHarness() {
  const [on, setOn] = useState(false);
  return <Toggle checked={on} onChange={setOn} label="示範模式" />;
}

describe('Toggle', () => {
  it('flips aria-checked', () => {
    render(<ToggleHarness />);
    const toggle = screen.getByRole('switch', { name: '示範模式' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Bang', () => {
  it('wraps titles ending in a full-width ！ or ？ and leaves others plain', () => {
    const { container, rerender } = render(<Bang>蓋章！</Bang>);
    expect(container.querySelector('.bang')?.textContent).toBe('蓋章！');

    rerender(<Bang>就吃 拉麵職人！</Bang>);
    expect(container.querySelector('.bang')?.textContent).toBe('就吃 拉麵職人！');

    rerender(<Bang>蓋章</Bang>);
    expect(container.querySelector('.bang')).toBeNull();
    expect(container.textContent).toBe('蓋章');
  });
});
