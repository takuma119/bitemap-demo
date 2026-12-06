import { Component, useEffect } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { CommentsListScreen } from '../screens/map/CommentsListScreen';
import { MapScreen } from '../screens/map/MapScreen';
import { ME_SCREENS } from '../screens/me';
import { ONBOARDING_SCREENS } from '../screens/onboarding';
import { isParity } from '../screens/onboarding/parity';
import { Page, TabBar } from '../ui';
import { SCREEN_BY_ID, TAB_TARGETS } from './screens';
import type { ScreenMeta } from './screens';
import { useForceDark } from './theme';
import { useSession } from './useSession';

/**
 * Keeps one broken screen from taking down the shell (and lets the shell's
 * provider-free unit tests still mount the screen and probe its route).
 */
class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return <p className="muted bm-placeholder">畫面載入失敗</p>;
    }
    return this.props.children;
  }
}

function Placeholder({ screen, hasTab = false }: { screen: ScreenMeta; hasTab?: boolean }) {
  return (
    <Page title={screen.zh} back={false} tab={hasTab}>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}

function ScreenBody({ screen, hasTab }: { screen: ScreenMeta; hasTab: boolean }) {
  // Only the map screens themselves draw map chrome; an overlay renders its
  // own content above the base map screen.
  if (screen.id === 'comments-list') return <CommentsListScreen />;
  return screen.id.startsWith('map-') ? (
    <MapScreen screen={screen} />
  ) : (
    <Placeholder screen={screen} hasTab={hasTab} />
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

  // First-run routing. Signing in decides between the map and onboarding;
  // `?parity=1` renders any screen directly so screenshots can visit each one.
  const { ready, session } = useSession();
  const screenId = found?.id ?? null;
  const onboarding = screenId !== null && screenId.startsWith('onboard-');

  useEffect(() => {
    if (isParity() || !ready || session == null) return;
    if (session.onboardingDone && onboarding) {
      void navigate('/', { replace: true });
    } else if (!session.onboardingDone && !onboarding) {
      void navigate('/onboard-creature', { replace: true });
    }
  }, [navigate, onboarding, ready, session]);

  if (!found) return null;

  const Screen = ONBOARDING_SCREENS[found.id];
  if (Screen) {
    return (
      <div className="ph-view" data-screen={found.id}>
        <Screen />
      </div>
    );
  }

  const MeScreen = ME_SCREENS[found.id];
  if (MeScreen) {
    return (
      <>
        <div className="ph-view" data-screen={found.id}>
          <ScreenBoundary>
            <MeScreen />
          </ScreenBoundary>
        </div>
        {found.tab ? (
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
              <ScreenBody screen={base} hasTab={base.tab !== null} />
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
        <ScreenBody screen={found} hasTab={!base && found.tab !== null} />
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
