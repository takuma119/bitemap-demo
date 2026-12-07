/** 平手轉盤 (`screens.md` §3): scaffold for WP4.4. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function RouletteScreen(): ReactNode {
  return (
    <Page title="平手轉盤" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
