import { useLocation, useNavigate } from 'react-router';

import { Page, TabBar } from '../ui';
import { SCREEN_BY_ID, TAB_TARGETS } from './screens';
import type { ScreenMeta } from './screens';
import { useForceDark } from './theme';

function Placeholder({ screen, hasTab = false }: { screen: ScreenMeta; hasTab?: boolean }) {
  return (
    <Page title={screen.zh} back={false} tab={hasTab}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}

export interface ScreenFrameProps {
  id: string;
}

/**
 * Mirrors V5.render: one `.ph-view[data-screen]` per screen. Overlay screens
 * draw their base screen, base tab bar and a scrim underneath; the scrim only
 * navigates back when the prototype marks the overlay `scrimBack`.
 */
export function ScreenFrame({ id }: ScreenFrameProps) {
  const found = SCREEN_BY_ID.get(id) ?? SCREEN_BY_ID.get('map-home');
  useForceDark(found?.dark === true);

  const navigate = useNavigate();
  const location = useLocation();

  if (!found) return null;

  const base = found.base ? SCREEN_BY_ID.get(found.base) : undefined;

  const goBack = () => {
    if (!base) return;
    // Opened from inside the app: real history back. A deep link has no app
    // history to pop, so fall back to the base route.
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate(base.path);
    }
  };

  return (
    <>
      <div className="ph-view" data-screen={found.id}>
        {base ? (
          <>
            <div className="ph-base" inert>
              <Placeholder screen={base} hasTab={base.tab !== null} />
              {base.tab ? (
                <TabBar
                  current={base.tab}
                  onSelect={(tab) => {
                    void navigate(TAB_TARGETS[tab]);
                  }}
                />
              ) : null}
            </div>
            <div
              className="scrim"
              data-back={found.scrimBack ? '' : undefined}
              onClick={found.scrimBack ? goBack : undefined}
            />
          </>
        ) : null}
        <Placeholder screen={found} hasTab={!base && found.tab !== null} />
      </div>
      {!base && found.tab ? (
        <TabBar
          current={found.tab}
          onSelect={(tab) => {
            void navigate(TAB_TARGETS[tab]);
          }}
        />
      ) : null}
    </>
  );
}
