import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { SCREEN_BY_ID } from '../app/screens';
import { ThemeProvider } from '../app/theme';
import ColoursPage from './ColoursPage';
import GalleryPage from './GalleryPage';
import SpecimenPage from './SpecimenPage';
import { SPECIMENS } from './specimens';

function renderInTheme(children: ReactNode) {
  return render(<ThemeProvider>{children}</ThemeProvider>);
}

describe('dev gallery', () => {
  it('renders the component gallery', () => {
    const { container } = renderInTheme(<GalleryPage />);
    expect(container.textContent).toContain('BiteMap 元件館');
    expect(container.querySelectorAll('.ic').length).toBeGreaterThan(20);
  });

  it('renders the colours page', () => {
    const { container } = renderInTheme(<ColoursPage />);
    expect(container.textContent).toContain('色彩系統');
    expect(container.textContent).toContain('番茄紅');
    expect(container.querySelectorAll('.cs-c').length).toBeGreaterThan(6);
  });

  it('resolves every specimen to a prototype screen', () => {
    for (const specimen of SPECIMENS) {
      if (specimen.key === 'colours') {
        expect(specimen.screen).toBe('colours');
      } else {
        expect(SCREEN_BY_ID.has(specimen.screen)).toBe(true);
      }
    }
  });

  it.each(SPECIMENS.map((specimen) => specimen.key))('renders specimen %s', (key) => {
    const path = `/__gallery/specimen/${key}?x=0&y=0&w=394&bg=bg`;
    const { container } = renderInTheme(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/__gallery/specimen/:key" element={<SpecimenPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(container.querySelector(`[data-specimen="${key}"]`)).not.toBeNull();
  });
});
