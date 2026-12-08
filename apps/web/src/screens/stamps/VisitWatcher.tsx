/**
 * The arrival watcher (WP5.2), mounted once for signed-in users by the app
 * shell. It turns visit state into the few actions that need navigation or
 * chrome outside a screen: open `map-arrive` for a nav visit, show the small
 * 「在{place}？蓋章」 prompt for a detected visit, move to `stamp-dry` when a
 * watched visit counts, toast a 乾了叫我 visit, and show the voided sheet.
 */
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { ALL_SCREENS } from '../../app/screens';
import { clearNavState, useNavState } from '../../map/navState';
import { useTRPC } from '../../lib/trpc';
import { useViewer } from '../../lib/useViewer';
import { Button, Icon, Modal, Scrim } from '../../ui';
import { nextVisitRoute, type VisitRoute } from './visitRoute';
import { activeVisit, consumeNotify, recordVisit, useVisitStore } from './visitStore';

function arriveShownKey(visitId: string): string {
  return `bm:visit-arrive-shown:${visitId}`;
}

function isArriveShown(visitId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(arriveShownKey(visitId)) !== null;
  } catch {
    return false;
  }
}

function markArriveShown(visitId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(arriveShownKey(visitId), '1');
  } catch {
    // Private mode / quota: continue without throwing.
  }
}

function screenOf(pathname: string): string | null {
  return ALL_SCREENS.find((screen) => screen.path === pathname)?.id ?? null;
}

function routeFor(
  state: ReturnType<typeof useVisitStore>,
  screen: string | null,
  visitParam: string | null,
): VisitRoute {
  if (screen === 'chengju') return { kind: 'none' };
  const visit = activeVisit(state);
  if (visit === null) return { kind: 'none' };
  return nextVisitRoute(
    {
      visitId: visit.visitId,
      placeName: visit.placeName,
      nav: visit.nav,
      notify: state.notify[visit.visitId] === true,
    },
    visit.status,
    { screen, visitId: visitParam },
  );
}

export function VisitWatcher(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const viewer = useViewer();
  const state = useVisitStore();
  const nav = useNavState();
  const signedIn = viewer.kind === 'user' && viewer.onboardingDone;

  const current = useQuery({
    ...trpc.stamps.current.queryOptions(),
    enabled: signedIn,
    retry: false,
  });
  useEffect(() => {
    if (current.data !== null && current.data !== undefined) recordVisit(current.data);
  }, [current.data]);

  const screen = screenOf(location.pathname);
  const visitParam = new URLSearchParams(location.search).get('visit');
  const route = routeFor(state, screen, visitParam);

  useEffect(() => {
    if (screen === 'map-arrive' && visitParam !== null) {
      markArriveShown(visitParam);
    }
  }, [screen, visitParam]);

  useEffect(() => {
    if (route.kind === 'arrive') {
      if (isArriveShown(route.visitId)) return;
      markArriveShown(route.visitId);
      clearNavState();
      void navigate(`/map-arrive?visit=${encodeURIComponent(route.visitId)}`, { replace: true });
    } else if (route.kind === 'stamp-dry') {
      void navigate(`/stamp-dry?visit=${encodeURIComponent(route.visitId)}`, { replace: true });
    }
  }, [route, navigate]);

  // The toast lives as long as the pending 乾了叫我 request; after the timeout
  // the request is consumed (no local timer state to clean up).
  useEffect(() => {
    if (route.kind !== 'toast') return undefined;
    const timer = window.setTimeout(() => consumeNotify(route.visitId), 3_200);
    return () => window.clearTimeout(timer);
  }, [route]);

  // `MapNavScreen` navigates to the arrival screen itself, so this watcher may
  // never run its own arrive branch; clear the walking state here too once the
  // arrival screen has taken over (or the visit ended).
  const visit = activeVisit(state);
  useEffect(() => {
    if (nav === null || visit === null || nav.placeId !== visit.placeId) return;
    const onFlow = visitParam === visit.visitId && (screen === 'map-arrive' || screen === 'stamp');
    if (onFlow || visit.status !== 'dwelling') clearNavState();
  }, [nav, visit, visitParam, screen]);

  if (!signedIn) return null;

  return (
    <>
      {route.kind === 'prompt' ? (
        <div className="bm-visit-prompt">
          <button
            type="button"
            className="pill coral"
            onClick={() => void navigate(`/map-arrive?visit=${encodeURIComponent(route.visitId)}`)}
          >
            <Icon name="pin" className="ic-s" />在{route.placeName}？蓋章
          </button>
        </div>
      ) : null}
      {route.kind === 'toast' ? (
        <button
          type="button"
          className="bm-toast bm-stamp-toast"
          role="status"
          onClick={() => {
            consumeNotify(route.visitId);
            void navigate(`/stamp-dry?visit=${encodeURIComponent(route.visitId)}`);
          }}
        >
          {route.placeName} 的印章乾了
        </button>
      ) : null}
      {route.kind === 'voided' ? (
        <>
          <Scrim />
          <Modal bot animUp className="bm-voided-sheet">
            <div className="m-hd">
              <span />
              <div className="hd-t">沒待滿 3 分鐘，這次不算</div>
              <span />
            </div>
            <Button variant="coral" full onClick={() => void navigate('/', { replace: true })}>
              好
            </Button>
          </Modal>
        </>
      ) : null}
    </>
  );
}
