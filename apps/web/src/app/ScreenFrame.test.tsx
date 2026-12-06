import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { describe, expect, it } from 'vitest';

import { ScreenFrame } from './ScreenFrame';
import { ThemeProvider } from './theme';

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
});
