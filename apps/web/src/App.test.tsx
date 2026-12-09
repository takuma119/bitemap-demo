import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { AppProviders } from './lib/providers';

describe('<App />', () => {
  it('boots on map-home', async () => {
    window.history.replaceState(null, '', '/');
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    // jsdom has no WebGL, so the map shell shows its graceful list fallback.
    expect(await screen.findByTestId('map-webgl-fallback')).toBeVisible();
    expect(screen.queryByText('WP 待做')).toBeNull();
  });

  it('flags map routes with data-map-active and clears it elsewhere', async () => {
    // Answer auth.session with an onboarding-done session so the route guard
    // keeps this mount on the map instead of bouncing it to onboarding (the
    // same stub ScreenFrame.test.tsx uses). Every other fetch rejects, so
    // queries land in their error fallback exactly as in the test above.
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.includes('auth.session')) {
          return Promise.reject(new Error(`unexpected fetch in App test: ${url}`));
        }
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              result: {
                data: {
                  userId: '01900000-0000-7000-8000-000000000001',
                  role: 'user',
                  onboardingDone: true,
                },
              },
            }),
        } as Response);
      }),
    );
    const { container, unmount } = render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('map-webgl-fallback')).toBeVisible();
    });
    expect(document.documentElement.dataset.mapActive).toBe('1');

    const tabs = container.querySelectorAll('nav.ph-tabs button');
    expect(tabs).toHaveLength(4);
    fireEvent.click(tabs[1]!);
    await waitFor(() => {
      expect(document.documentElement.dataset.mapActive).toBeUndefined();
    });

    fireEvent.click(container.querySelectorAll('nav.ph-tabs button')[0]!);
    await waitFor(() => {
      expect(document.documentElement.dataset.mapActive).toBe('1');
    });

    unmount();
    expect(document.documentElement.dataset.mapActive).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
