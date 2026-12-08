/**
 * 抵達 (`screens.md` map-arrive): the arrival card over the dimmed map. The
 * ring fills from the server's `arrivedAt`, 蓋章 opens the drying screen and
 * 先不用 cancels the visit; 不是這家？ lists the nearby places.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SpeciesKey, VisitSummary } from '@bitemap/shared';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC } from '../../lib/trpc';
import { useMapMe } from '../map/useMapMe';
import { Button, Creature, Icon, Modal, Page, Scrim, Tile } from '../../ui';
import { ProgressRing } from './ProgressRing';
import { arrivalLine, arrivalStampcopy, formatArrival, ringFraction } from './stampCopy';
import { useServerNow } from './useServerNow';
import { recordVisit } from './visitStore';

const ARRIVAL_RING_RADIUS = 52;

export interface ArrivalViewProps {
  visit: VisitSummary;
  /** A server-clock instant (the ring's numerator). */
  now: number;
  species: SpeciesKey;
  onPress: () => void;
  onSkip: () => void;
  onSwitch: () => void;
  busy?: boolean;
}

/** The markup the RTL tests pin; the container supplies live data/actions. */
export function ArrivalView({
  visit,
  now,
  species,
  onPress,
  onSkip,
  onSwitch,
  busy = false,
}: ArrivalViewProps): ReactNode {
  const fraction = ringFraction(now, visit.arrivedAt, visit.dwellMs);
  return (
    <>
      <div className="fl" style={{ top: 54, left: 0, right: 0, justifyContent: 'center' }}>
        <span className="routechip">
          <Icon name="walk" className="ic-s" />
          {visit.placeName}・到了
        </span>
      </div>
      <div className="sheet notab nav2">
        <span className="handle" />
        <div className="nv-arr">
          <b>到了</b>
          <span>· {formatArrival(visit.arrivedAt)} 抵達</span>
        </div>
        <div className="nv-act">
          <button type="button" className="b line" onClick={onSkip}>
            結束
          </button>
        </div>
      </div>
      <Scrim />
      <div className="modal arr anim-up" role="dialog" aria-label="抵達">
        <div className="arr-ring">
          <ProgressRing fraction={fraction} size={110} viewBox={120} radius={ARRIVAL_RING_RADIUS} />
          <span className="arr-art">
            <Creature species={species} frame="source" size={60} />
          </span>
        </div>
        <span className="arr-k">{arrivalLine(visit.arrivedAt)}</span>
        <h3 className="arr-t">到了！{visit.placeName}</h3>
        <p className="arr-l">{arrivalStampcopy(visit.dwellMs)}</p>
        <button
          type="button"
          className="bm-arrival-switch"
          aria-label="不是這家？"
          onClick={onSwitch}
        >
          不是這家？
        </button>
        <div className="arr-act">
          <button type="button" className="b coral" disabled={busy} onClick={onPress}>
            蓋章
          </button>
          <button type="button" className="b line" disabled={busy} onClick={onSkip}>
            先不用
          </button>
        </div>
      </div>
    </>
  );
}

export function MapArriveScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const signedIn = session?.onboardingDone === true;
  const { me } = useMapMe(signedIn);
  const reduced = useReducedMotion();
  const now = useServerNow(reduced);
  const visitId = new URLSearchParams(location.search).get('visit');
  const [switching, setSwitching] = useState(false);

  const visitQuery = useQuery({
    ...trpc.stamps.visit.queryOptions({ visitId: visitId ?? '' }),
    enabled: signedIn && visitId !== null,
    retry: false,
  });

  const candidates = useQuery({
    ...trpc.stamps.switchCandidates.queryOptions({ visitId: visitId ?? '' }),
    enabled: signedIn && visitId !== null && switching,
    retry: false,
  });

  const press = useMutation(
    trpc.stamps.press.mutationOptions({
      onSuccess: (summary) => {
        recordVisit(summary);
        void navigate(`/stamp?visit=${encodeURIComponent(summary.visitId)}`, { replace: true });
      },
    }),
  );
  const skip = useMutation(
    trpc.stamps.skip.mutationOptions({
      onSuccess: (summary) => {
        recordVisit(summary);
        void navigate('/', { replace: true });
      },
    }),
  );
  const switchPlace = useMutation(
    trpc.stamps.switchPlace.mutationOptions({
      onSuccess: (summary) => {
        recordVisit(summary);
        setSwitching(false);
        void queryClient.invalidateQueries({
          queryKey: trpc.stamps.visit.queryKey({ visitId: summary.visitId }),
        });
      },
    }),
  );

  const visit = visitQuery.data;
  if (visitId === null) {
    return (
      <Page title="抵達" back={false}>
        <p className="muted">找不到這次抵達。</p>
      </Page>
    );
  }
  if (visit === undefined) {
    return <Page title="抵達" back={false} />;
  }
  if (visit.status !== 'dwelling') {
    return (
      <Page title="抵達" back={false}>
        <p className="muted">這次抵達已經結束了。</p>
        <Button variant="line" full onClick={() => void navigate('/')}>
          回地圖
        </Button>
      </Page>
    );
  }

  return (
    <div className="bm-arrive-ui" data-visit-id={visit.visitId}>
      <ArrivalView
        visit={visit}
        now={now}
        species={me?.species ?? 'bun'}
        busy={press.isPending || skip.isPending}
        onPress={() => press.mutate({ visitId: visit.visitId })}
        onSkip={() => skip.mutate({ visitId: visit.visitId })}
        onSwitch={() => setSwitching(true)}
      />
      {switching ? (
        <Modal bot animUp className="bm-switch-sheet">
          <div className="m-hd">
            <button
              type="button"
              className="rb"
              aria-label="關閉"
              onClick={() => setSwitching(false)}
            >
              <Icon name="x" />
            </button>
            <div className="hd-t">不是這家？</div>
            <span />
          </div>
          {candidates.data === undefined || candidates.data.length === 0 ? (
            <p className="muted">附近 60 公尺內沒有其他店家。</p>
          ) : (
            candidates.data.map((candidate) => (
              <button
                type="button"
                className="row"
                key={candidate.id}
                disabled={switchPlace.isPending}
                onClick={() =>
                  switchPlace.mutate({ visitId: visit.visitId, placeId: candidate.id })
                }
              >
                <Tile cuisine={candidate.category} iconSize={30} />
                <span className="tx">
                  <b>{candidate.name}</b>
                  <small>{candidate.distanceM} 公尺</small>
                </span>
                <Icon name="chev" className="faint" />
              </button>
            ))
          )}
        </Modal>
      ) : null}
    </div>
  );
}
