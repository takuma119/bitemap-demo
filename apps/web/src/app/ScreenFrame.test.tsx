import type { AppRouter } from '@bitemap/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TRPCProvider } from '../lib/trpc';
import { OnboardingProvider } from '../screens/onboarding/OnboardingContext';
import { ScreenFrame } from './ScreenFrame';
import { ThemeProvider } from './theme';

interface FakeSession {
  userId: string;
  role: string;
  onboardingDone: boolean;
}

const SIGNED_IN_SESSION: FakeSession = {
  userId: '01900000-0000-7000-8000-000000000001',
  role: 'user',
  onboardingDone: true,
};

/**
 * `useSession` reads `auth.session` with a plain `fetch`. Answer it here so
 * the guard sees a real settled session (`ready` with a value) instead of the
 * rejected-fetch fallback a provider-free render would otherwise get.
 */
function mockSessionFetch(session: FakeSession | null) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('auth.session')) {
      return Promise.reject(new Error(`unexpected fetch in ScreenFrame test: ${url}`));
    }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ result: { data: session } }),
    } as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Lets the session fetch settle and the guard effect run. */
async function flushSession() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

function renderScreen(initial: string, id: string) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[initial]}>
        <ScreenFrame id={id} />
        <LocationProbe />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

/**
 * The onboarding screens render without a `ScreenBoundary`, so the phone
 * step needs the real providers (with a stub tRPC link) to mount at all.
 */
function renderScreenWithProviders(initial: string, id: string) {
  const link: TRPCLink<AppRouter> = () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      const data =
        opts.op.path === 'auth.config'
          ? { phoneAuthProvider: 'otp', lineEnabled: false, googleEnabled: false }
          : null;
      observer.next({ result: { data } });
      observer.complete();
    });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const trpcClient = createTRPCClient<AppRouter>({ links: [link] });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
          <OnboardingProvider>
            <MemoryRouter initialEntries={[initial]}>
              <ScreenFrame id={id} />
              <LocationProbe />
            </MemoryRouter>
          </OnboardingProvider>
        </TRPCProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

function OverlayJourney() {
  const navigate = useNavigate();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void navigate('/precise');
        }}
      >
        open precise
      </button>
      <Routes>
        <Route path="/me" element={<ScreenFrame id="me" />} />
        <Route path="/precise" element={<ScreenFrame id="precise" />} />
      </Routes>
      <LocationProbe />
    </>
  );
}

describe('<ScreenFrame />', () => {
  beforeEach(() => {
    mockSessionFetch(SIGNED_IN_SESSION);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws an overlay over its base screen, base tab bar and a scrim', () => {
    const { container } = renderScreen('/ghost-card', 'ghost-card');

    const view = container.querySelector('.ph-view');
    expect(view).toHaveAttribute('data-screen', 'ghost-card');

    const base = container.querySelector('.ph-base');
    expect(base).not.toBeNull();
    expect(base).toHaveAttribute('inert');
    expect(base?.querySelector('.bm-map-ui')).not.toBeNull();
    expect(base?.querySelector('nav.ph-tabs')).not.toBeNull();

    const scrim = container.querySelector('.scrim');
    expect(scrim).toHaveAttribute('data-back');

    expect(container.textContent).toContain('匿名食靈卡');
    expect(container.textContent).toContain('WP 待做');
    // The overlay itself never renders a second tab bar.
    expect(container.querySelectorAll('.ph-view > nav.ph-tabs')).toHaveLength(0);
  });

  it('shows the tab bar for a tab screen and no overlay chrome', () => {
    const { container } = renderScreen('/', 'map-home');

    expect(container.querySelector('.ph-base')).toBeNull();
    expect(container.querySelector('.scrim')).toBeNull();
    const tabs = container.querySelector('nav.ph-tabs');
    expect(tabs).not.toBeNull();
    expect(tabs?.querySelector('button.on')?.textContent).toContain('地圖');
  });

  it('falls back to the base route when a scrimBack overlay has no app history', () => {
    renderScreen('/precise', 'precise');

    fireEvent.click(document.querySelector('.scrim') as Element);
    expect(screen.getByTestId('path')).toHaveTextContent('/visibility');
  });

  it('uses history back for a scrimBack overlay opened from inside the app', () => {
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/me']}>
          <OverlayJourney />
        </MemoryRouter>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'open precise' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/precise');
    const scrim = document.querySelector('.scrim');
    expect(scrim).not.toBeNull();
    fireEvent.click(scrim as Element);
    expect(screen.getByTestId('path')).toHaveTextContent('/me');
  });

  it('does not navigate from a scrim when the overlay is not scrimBack', () => {
    renderScreen('/wave', 'wave');

    fireEvent.click(document.querySelector('.scrim') as Element);
    expect(screen.getByTestId('path')).toHaveTextContent('/wave');
  });

  describe('unsigned visitors', () => {
    beforeEach(() => {
      mockSessionFetch(null);
    });

    it('redirects / to /onboard-phone and renders no protected screen', async () => {
      const { container } = renderScreen('/', 'map-home');

      await waitFor(() => {
        expect(screen.getByTestId('path')).toHaveTextContent('/onboard-phone');
      });
      expect(container.querySelector('.ph-view')).toBeNull();
    });

    it('stays on /legal/privacy', async () => {
      const { container } = renderScreen('/legal/privacy', 'legal-privacy');

      await flushSession();
      expect(screen.getByTestId('path')).toHaveTextContent('/legal/privacy');
      expect(container.querySelector('.ph-view')).not.toBeNull();
    });

    it('stays on /j/:token (the guest screen)', async () => {
      const { container } = renderScreen('/j/abc', 'guest');

      await flushSession();
      expect(screen.getByTestId('path')).toHaveTextContent('/j/abc');
      expect(container.querySelector('.ph-view')).not.toBeNull();
    });

    it('stays on /onboard-phone', async () => {
      const { container } = renderScreenWithProviders('/onboard-phone', 'onboard-phone');

      await flushSession();
      expect(screen.getByTestId('path')).toHaveTextContent('/onboard-phone');
      expect(container.querySelector('.ph-view')).not.toBeNull();
    });
  });
});
