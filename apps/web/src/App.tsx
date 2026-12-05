import type { ComponentType } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import type { RouteObject } from 'react-router';

import './styles';
import { ScreenFrame } from './app/ScreenFrame';
import { SCREENS } from './app/screens';
import { ThemeProvider } from './app/theme';
import { OnboardingProvider } from './screens/onboarding';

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

const routes: RouteObject[] = SCREENS.map((screen) => ({
  path: screen.path,
  element: <ScreenFrame id={screen.id} />,
}));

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
  return (
    <ThemeProvider>
      <OnboardingProvider>
        <div className="bm-app">
          <RouterProvider router={router} />
          {PARITY_MODE ? <div className="bm-parity-home" /> : null}
        </div>
      </OnboardingProvider>
    </ThemeProvider>
  );
}
