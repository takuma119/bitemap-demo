import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from './App';

describe('<App />', () => {
  it('boots on map-home with its placeholder', async () => {
    window.history.replaceState(null, '', '/');
    render(<App />);

    expect(await screen.findByText('地圖首頁')).toBeVisible();
    expect(screen.getByText('WP 待做')).toBeVisible();
  });
});
