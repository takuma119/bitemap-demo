import { useEffect } from 'react';
import type { ComponentType } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import type { RouteObject } from 'react-router';

import './styles';
import { ScreenFrame } from './app/ScreenFrame';
import { ALL_SCREENS, isMapScreen } from './app/screens';
import { ThemeProvider } from './app/theme';
import { AudioProvider } from './lib/audio';
import { setUnauthorizedHandler } from './lib/providers';
import { MapHost } from './map/MapHost';
import { PwaInstallGate } from './pwa/PwaInstallGate';
import { PendingQrAdd } from './screens/friends';
import { LevelUpWatcher } from './screens/me';
import { ChengjuWatcher } from './screens/meals';
import { NotificationToast } from './screens/notifications';
import { OnboardingProvider } from './screens/onboarding';
import { VisitWatcher } from './screens/stamps';

// The theme module sets `data-parity` from `?parity=1` before this module runs.
const PARITY_MODE =
  import.meta.env.DEV &&
  typeof document !== 'undefined' &&
  document.documentElement.dataset.parity === '1';

function lazy(loader: () => Promise<{ default: ComponentType }>): () => Promise<{
  Component: ComponentType;
}> {
  return async () => ({ Component: (await loader()).default });
}

/**
 * One MapHost for the whole app: it owns the only WebGL context and stays
 * mounted across map-screen navigation. Non-map routes hide it.
 */
function MapLayout() {
  const location = useLocation();
  const screenId = ALL_SCREENS.find((screen) => screen.path === location.pathname)?.id;
  const mapVisible = screenId !== undefined && isMapScreen(screenId);
  // The solid status-bar strip (base.css) covers non-map views only; the map
  // stays full-bleed under the translucent status bar.
  useEffect(() => {
    if (!mapVisible) {
      delete document.documentElement.dataset.mapActive;
      return;
    }
    document.documentElement.dataset.mapActive = '1';
    return () => {
      delete document.documentElement.dataset.mapActive;
    };
  }, [mapVisible]);
  return (
    <MapHost visible={mapVisible} screenId={screenId}>
      <Outlet />
      <PendingQrAdd />
      <VisitWatcher />
      <ChengjuWatcher />
      <LevelUpWatcher />
      <NotificationToast />
    </MapHost>
  );
}

const routes: RouteObject[] = [
  {
    element: <MapLayout />,
    children: [
      ...ALL_SCREENS.map((screen) => ({
        path: screen.path,
        element: <ScreenFrame id={screen.id} />,
      })),
      // The guest link carries its token in the path (`/j/:token`).
      { path: '/j/:token', element: <ScreenFrame id="guest" /> },
    ],
  },
];

// Unknown paths land on map-home, as V5 falls back to map-home.
routes.push({ path: '*', element: <Navigate to="/" replace /> });

// The gallery is dev-only. The whole block is removed from the production
// bundle, including its lazy imports and its `__gallery` path strings.
if (import.meta.env.DEV) {
  routes.unshift(
    { path: '/__gallery', lazy: lazy(() => import('./gallery/GalleryPage')) },
    { path: '/__gallery/colours', lazy: lazy(() => import('./gallery/ColoursPage')) },
    { path: '/__gallery/creatures', lazy: lazy(() => import('./gallery/CreaturesPage')) },
    { path: '/__gallery/specimen/:key', lazy: lazy(() => import('./gallery/SpecimenPage')) },
  );
}

const router = createBrowserRouter(routes);

export function App() {
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!router.state.location.pathname.startsWith('/onboard-')) {
        void router.navigate('/onboard-phone', { replace: true });
      }
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  return (
    <ThemeProvider>
      <AudioProvider>
        <OnboardingProvider>
          <div className="bm-app">
            <PwaInstallGate>
              <RouterProvider router={router} />
            </PwaInstallGate>
            {PARITY_MODE ? <div className="bm-parity-home" /> : null}
          </div>
        </OnboardingProvider>
      </AudioProvider>
    </ThemeProvider>
  );
}
