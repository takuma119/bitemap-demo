/** 飯局聊天 (`screens.md` §3): scaffold for WP4.5. */
import type { ReactNode } from 'react';

import { Page } from '../../ui';

export function MealChatScreen(): ReactNode {
  return (
    <Page title="飯局聊天" back={false}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}
