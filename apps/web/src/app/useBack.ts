import { useCallback, useContext } from 'react';
import {
  UNSAFE_DataRouterContext,
  UNSAFE_LocationContext,
  UNSAFE_NavigationContext,
  useInRouterContext,
  useLocation,
  useNavigate,
} from 'react-router';

/** True when the router history holds a real in-app entry to go back to. */
function canGoBackInApp(locationKey: string): boolean {
  if (typeof window === 'undefined') return locationKey !== 'default';
  const idx = (window.history.state as { idx?: number } | null)?.idx;
  return typeof idx === 'number' ? idx > 0 : locationKey !== 'default';
}

/**
 * Back handler that never dead-ends: pops real in-app history when there is
 * one, otherwise replaces with `fallback` (a push would loop back here).
 */
export function useBack(fallback = '/'): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    if (canGoBackInApp(location.key)) {
      void navigate(-1);
    } else {
      void navigate(fallback, { replace: true });
    }
  }, [fallback, location.key, navigate]);
}

/**
 * Like `useBack`, but returns `undefined` outside a Router context so
 * provider-free unit tests (and gallery specimens) render without a router.
 * `useNavigate`/`useLocation` throw without a router, so this reads the
 * router contexts directly and stays safe to call anywhere.
 */
export function useOptionalBack(fallback = '/'): (() => void) | undefined {
  const inRouter = useInRouterContext();
  const locationCtx = useContext(UNSAFE_LocationContext);
  const navCtx = useContext(UNSAFE_NavigationContext);
  const dataCtx = useContext(UNSAFE_DataRouterContext);
  const locationKey = locationCtx?.location.key ?? 'default';
  const router = dataCtx?.router ?? null;
  const navigator = navCtx?.navigator ?? null;
  const handler = useCallback(() => {
    if (canGoBackInApp(locationKey)) {
      if (router !== null) void router.navigate(-1);
      else navigator?.go(-1);
    } else if (router !== null) {
      void router.navigate(fallback, { replace: true });
    } else if (navigator !== null) {
      navigator.replace(navigator.createHref(fallback));
    }
  }, [fallback, locationKey, navigator, router]);
  return inRouter && locationCtx !== null ? handler : undefined;
}
