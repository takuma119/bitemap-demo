import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { resetSessionCacheForTest } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { GhostCardScreen } from './GhostCardScreen';

const SIGNED_IN_SESSION = {
  userId: '01900000-0000-7000-8000-000000000001',
  role: 'user',
  onboardingDone: true,
};

/** `people.ghost` never settles, so the screen stays in its cold-load state. */
function pendingLink(): TRPCLink<AppRouter> {
  return () => () => observable<{ result: { data: unknown } }>(() => () => undefined);
}

function renderWithProviders(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = createTRPCClient<AppRouter>({ links: [pendingLink()] });
  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <GhostCardScreen />
        </MemoryRouter>
      </TRPCProvider>
    </QueryClientProvider>,
  );
}

function renderProviderFree(ui: ReactElement) {
  return render(<MemoryRouter initialEntries={['/ghost-card']}>{ui}</MemoryRouter>);
}

describe('<GhostCardScreen />', () => {
  beforeEach(() => {
    resetSessionCacheForTest();
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ result: { data: SIGNED_IN_SESSION } }),
        } as Response),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetSessionCacheForTest();
  });

  it('shows the layout-matched skeleton while people.ghost is pending', () => {
    const { container } = renderWithProviders('/ghost-card?g=ghost-1');

    const status = screen.getByRole('status', { name: '載入中' });
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveClass('bm-ghost-card-skel');
    expect(status.querySelector('.bm-ghost-skel-avatar')).not.toBeNull();
    // The bare loading header must be gone: no card title before data arrives.
    expect(container.textContent).not.toContain('匿名食靈卡');
  });

  it('includes the CTA placeholder on /ghost-card', () => {
    const { container } = renderWithProviders('/ghost-card?g=ghost-1');

    expect(container.querySelector('.bm-ghost-skel-cta')).not.toBeNull();
    expect(container.querySelector('.bm-ghost-skel-cap')).not.toBeNull();
  });

  it('omits the CTA placeholder on /ghost-eat', () => {
    const { container } = renderWithProviders('/ghost-eat?g=ghost-1');

    expect(container.querySelector('.bm-ghost-skel-banner')).not.toBeNull();
    expect(container.querySelector('.bm-ghost-skel-cta')).toBeNull();
    expect(container.querySelector('.bm-ghost-skel-cap')).toBeNull();
  });

  it('still renders the provider-free fallback title', () => {
    renderProviderFree(<GhostCardScreen />);

    expect(screen.getByText('匿名食靈卡')).toBeInTheDocument();
  });
});
