/** 飯局 (`screens.md` §3): scaffold for WP4.3. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function MealScreen(): ReactNode {
  return (
    <Page title="飯局" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
