import { Component, useEffect } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { AdminScreen } from '../screens/admin';
import { CHAT_SCREENS } from '../screens/chat';
import { FRIENDS_SCREENS } from '../screens/friends';
import { CommentsListScreen } from '../screens/map/CommentsListScreen';
import { IntentScreen } from '../screens/map/IntentScreen';
import { MapScreen } from '../screens/map/MapScreen';
import { ME_OVERLAY_SCREENS, ME_SCREENS, SafetyContactScreen, SafetyScreen } from '../screens/me';
import { MEAL_SCREENS } from '../screens/meals';
import { NotificationsScreen } from '../screens/notifications';
import { ONBOARDING_SCREENS } from '../screens/onboarding';
import { isParity } from '../screens/onboarding/parity';
import { PEOPLE_SCREENS } from '../screens/people';
import { PlaceEditScreen } from '../screens/places/PlaceEditScreen';
import { RankScreen } from '../screens/rank/RankScreen';
import { STAMP_SCREENS } from '../screens/stamps';
import { PlaceNewScreen } from '../screens/places/PlaceNewScreen';
import { PlacePinScreen } from '../screens/places/PlacePinScreen';
import { Page } from '../ui';
import { AppTabBar } from './AppTabBar';
import { isMapScreen, SCREEN_BY_ID, TAB_TARGETS } from './screens';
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

const PLACE_SCREENS: Record<string, () => ReactNode> = {
  'place-new': PlaceNewScreen,
  'place-edit': PlaceEditScreen,
  'place-pin': PlacePinScreen,
};

/** Map overlays that draw only their own chrome above the shared map. */
const MAP_EXTRA_SCREENS = new Set(['place-new', 'place-pin']);

/**
 * Screens an unsigned visitor may open: the first two onboarding steps, the
 * legal pages linked from the consent footer, and the guest meal link
 * (`/j/:token`, whose `guest` screen id carries the token in the path).
 */
const PUBLIC_SCREEN_IDS = new Set([
  'onboard-phone',
  'onboard-code',
  'legal-terms',
  'legal-privacy',
  'guest',
]);

function ScreenBody({ screen, hasTab }: { screen: ScreenMeta; hasTab: boolean }) {
  // Only the map screens themselves draw map chrome; an overlay renders its
  // own content above the base map screen.
  if (screen.id === 'comments-list') return <CommentsListScreen />;
  if (screen.id === 'intent') return <IntentScreen />;
  const PeopleScreen = PEOPLE_SCREENS[screen.id];
  if (PeopleScreen !== undefined) return <PeopleScreen />;
  if (screen.id === 'safety-contact') return <SafetyContactScreen />;
  // 安全聯絡人 is a sheet over the real 安全中心, drawn as its base.
  if (screen.id === 'safety') return <SafetyScreen />;
  const PlaceScreen = PLACE_SCREENS[screen.id];
  if (PlaceScreen !== undefined) return <PlaceScreen />;
  const ChatScreen = CHAT_SCREENS[screen.id];
  if (ChatScreen !== undefined) return <ChatScreen />;
  // Overlays over a `me` screen (precise over visibility) draw that base too.
  const MeOverlay = ME_OVERLAY_SCREENS[screen.id];
  if (MeOverlay !== undefined) {
    return (
      <ScreenBoundary>
        <MeOverlay />
      </ScreenBoundary>
    );
  }
  const MeBody = ME_SCREENS[screen.id];
  if (MeBody !== undefined) {
    return (
      <ScreenBoundary>
        <MeBody />
      </ScreenBoundary>
    );
  }
  const MealBody = MEAL_SCREENS[screen.id];
  if (MealBody !== undefined) {
    return (
      <ScreenBoundary>
        <MealBody />
      </ScreenBoundary>
    );
  }
  const StampBody = STAMP_SCREENS[screen.id];
  if (StampBody !== undefined) {
    return (
      <ScreenBoundary>
        <StampBody />
      </ScreenBoundary>
    );
  }
  if (screen.id === 'rank') {
    return (
      <ScreenBoundary>
        <RankScreen />
      </ScreenBoundary>
    );
  }
  if (screen.id === 'notifications') {
    return (
      <ScreenBoundary>
        <NotificationsScreen />
      </ScreenBoundary>
    );
  }
  if (screen.id === 'admin') {
    return (
      <ScreenBoundary>
        <AdminScreen />
      </ScreenBoundary>
    );
  }
  return screen.id.startsWith('map-') ? (
    <MapScreen screen={screen} />
  ) : (
    <Placeholder screen={screen} hasTab={hasTab} />
  );
}

/** Standalone page screens own an opaque surface; map-backed and based screens stay transparent. */
function hasOpaquePageSurface(screen: ScreenMeta): boolean {
  return screen.base === undefined && !isMapScreen(screen.id);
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
  const parity = isParity();
  const isPublicRoute = screenId !== null && PUBLIC_SCREEN_IDS.has(screenId);
  // Unsigned visitors must not see protected screens: hold the render blank
  // while the effect below sends them to the phone step.
  const unsignedBlocked = !parity && ready && session === null && !isPublicRoute;

  useEffect(() => {
    if (parity || !ready) return;
    if (session === null) {
      if (!isPublicRoute) {
        void navigate('/onboard-phone', { replace: true });
      }
      return;
    }
    if (session.onboardingDone && onboarding) {
      void navigate('/', { replace: true });
    } else if (!session.onboardingDone && !onboarding) {
      void navigate('/onboard-creature', { replace: true });
    }
  }, [navigate, onboarding, parity, isPublicRoute, ready, session]);

  if (!found) return null;
  if (unsignedBlocked) return null;

  const Screen = ONBOARDING_SCREENS[found.id];
  if (Screen) {
    return (
      <div
        key={found.id}
        className="ph-view"
        data-screen={found.id}
        data-page-surface={hasOpaquePageSurface(found) ? 'opaque' : undefined}
      >
        <Screen />
      </div>
    );
  }

  const FriendsScreen = FRIENDS_SCREENS[found.id];
  if (FriendsScreen) {
    return (
      <>
        <div
          key={found.id}
          className="ph-view"
          data-screen={found.id}
          data-page-surface={hasOpaquePageSurface(found) ? 'opaque' : undefined}
        >
          <ScreenBoundary>
            <FriendsScreen />
          </ScreenBoundary>
        </div>
        {found.tab ? (
          <AppTabBar
            current={found.tab}
            onSelect={(tab) => {
              void navigate(TAB_TARGETS[tab]);
            }}
          />
        ) : null}
      </>
    );
  }

  const MeScreen = ME_SCREENS[found.id];
  if (MeScreen) {
    return (
      <>
        <div
          key={found.id}
          className="ph-view"
          data-screen={found.id}
          data-page-surface={hasOpaquePageSurface(found) ? 'opaque' : undefined}
        >
          <ScreenBoundary>
            <MeScreen />
          </ScreenBoundary>
        </div>
        {found.tab ? (
          <AppTabBar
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
  // The contribution map overlays use `base: 'map-home'` only so
  // `isMapScreen` keeps the shared map mounted; they draw their own chrome and
  // must not render the home screen or a blocking scrim underneath.
  const isMapExtra = MAP_EXTRA_SCREENS.has(found.id);
  const drawsBase = base !== undefined && !isMapExtra;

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
      <div
        key={found.id}
        className="ph-view"
        data-screen={found.id}
        data-page-surface={hasOpaquePageSurface(found) ? 'opaque' : undefined}
      >
        {base !== undefined && drawsBase ? (
          <>
            <div className="ph-base" inert>
              <div
                className="ph-view"
                data-screen={base.id}
                data-page-surface={hasOpaquePageSurface(base) ? 'opaque' : undefined}
                data-under-overlay={parity ? undefined : '1'}
              >
                <ScreenBody screen={base} hasTab={base.tab !== null} />
              </div>
              {base.tab ? (
                <AppTabBar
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
        <ScreenBody screen={found} hasTab={!drawsBase && found.tab !== null} />
      </div>
      {!drawsBase && found.tab ? (
        <AppTabBar
          current={found.tab}
          onSelect={(tab) => {
            void navigate(TAB_TARGETS[tab]);
          }}
        />
      ) : null}
    </>
  );
}
