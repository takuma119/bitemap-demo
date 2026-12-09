import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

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
});
