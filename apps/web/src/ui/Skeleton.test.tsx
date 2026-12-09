import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Skeleton, isColdPending } from './Skeleton';

describe('Skeleton', () => {
  it('renders the requested number of bars with a busy status', () => {
    const { container } = render(<Skeleton lines={3} height={20} />);
    expect(container.querySelectorAll('.bm-skel-bar')).toHaveLength(3);
    const status = screen.getByRole('status', { name: '載入中' });
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('renders children inside the wrapper when given', () => {
    render(<Skeleton>骨架</Skeleton>);
    expect(screen.getByText('骨架')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '載入中' })).toHaveAttribute('aria-busy', 'true');
  });
});

describe('isColdPending', () => {
  it('is true only with no cached data while pending', () => {
    expect(isColdPending({ data: undefined, isPending: true })).toBe(true);
    expect(isColdPending({ data: { items: [] }, isPending: true })).toBe(false);
    expect(isColdPending({ data: undefined, isPending: false })).toBe(false);
    expect(isColdPending({ data: null, isPending: true })).toBe(false);
  });
});
