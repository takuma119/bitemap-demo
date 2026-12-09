import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import { Page } from '../ui/Shell';
import { useBack } from './useBack';

function Pathname() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function BackHarness({ fallback }: { fallback: string }) {
  const back = useBack(fallback);
  return (
    <>
      <button type="button" onClick={back}>
        返回
      </button>
      <Pathname />
    </>
  );
}

describe('useBack', () => {
  it('deep link (single entry) replaces with the fallback instead of dead-ending', () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<BackHarness fallback="/rank" />} />
          <Route path="/rank" element={<Pathname />} />
          <Route path="/me" element={<Pathname />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(screen.getByTestId('path').textContent).toBe('/rank');
  });

  it('in-app history (second entry) pops instead of replacing with the fallback', () => {
    render(
      <MemoryRouter initialEntries={['/me', '/settings']} initialIndex={1}>
        <Routes>
          <Route path="/settings" element={<BackHarness fallback="/rank" />} />
          <Route path="/rank" element={<Pathname />} />
          <Route path="/me" element={<Pathname />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(screen.getByTestId('path').textContent).toBe('/me');
  });
});

describe('Page back button', () => {
  it('renders a type="button" back button that works without an onBack prop (in router)', () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <Page title="設定">內容</Page>
                <Pathname />
              </>
            }
          />
          <Route path="/" element={<Pathname />} />
        </Routes>
      </MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: '返回' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(screen.getByTestId('path').textContent).toBe('/');
  });

  it('renders provider-free (no router) without throwing', () => {
    render(<Page title="設定">內容</Page>);
    const button = screen.getByRole('button', { name: '返回' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(screen.getByText('內容')).toBeInTheDocument();
  });
});
