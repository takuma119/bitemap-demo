/** 選一家店 (app-only, `screens.md` §7): scaffold for WP4.3. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function PlacePickerScreen(): ReactNode {
  return (
    <Page title="選一家店" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
