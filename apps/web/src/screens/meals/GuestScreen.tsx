/** LINE 訪客 (`screens.md` §3): scaffold for WP4.3. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function GuestScreen(): ReactNode {
  return (
    <Page title="LINE 訪客" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
