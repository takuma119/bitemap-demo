/** 開放飯局 (`screens.md` §3): scaffold for WP4.6. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function TableScreen(): ReactNode {
  return (
    <Page title="開放飯局" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
