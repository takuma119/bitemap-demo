/** 滑完了 (`screens.md` §3): scaffold for WP4.4. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function DeckStripScreen(): ReactNode {
  return (
    <Page title="滑完了" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
