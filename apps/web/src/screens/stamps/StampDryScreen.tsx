/**
 * 印章乾了 (`screens.md` stamp-dry): the counted stamp, its rewards and the
 * 新增照片 hook WP5.8 fills in. The drop animation is skipped under reduced
 * motion.
 */
import { useQuery } from '@tanstack/react-query';
import type { StampsVisitOutput } from '@bitemap/shared';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC } from '../../lib/trpc';
import { Bang, Button, Coin, Icon, Modal, Page, Scrim, Tag } from '../../ui';
import { foodIconUrl } from '../../ui';
import { firstVisitRewardText, stampDryLine, stampRewardText } from './stampCopy';

export interface StampDryViewProps {
  visit: StampsVisitOutput;
  reducedMotion: boolean;
  onDone: () => void;
  /** WP5.8 wires this to the photo upload; it does nothing here on purpose. */
  onAddPhoto?: () => void;
}

export function StampDryView({
  visit,
  reducedMotion,
  onDone,
  onAddPhoto,
}: StampDryViewProps): ReactNode {
  const reward = stampRewardText(visit.rewards);
  const firstVisit = firstVisitRewardText(visit.rewards);
  const dropClass = reducedMotion ? '' : visit.method === 'auto' ? 'splat' : 'popin';
  return (
    <>
      <Scrim />
      <Modal notab bot animUp className="bm-dry-card">
        <div className={['bm-dry-art', dropClass].filter(Boolean).join(' ')}>
          <img src={foodIconUrl(visit.category)} alt="" width={74} height={74} />
          <span className="bm-dry-check">
            <Icon name="check" />
          </span>
        </div>
        <h2 className="big-t bm-dry-title">
          <Bang>印章乾了！</Bang>
        </h2>
        <p className="muted bm-dry-line">{stampDryLine(visit.method, visit.placeName)}</p>
        {reward === null ? null : (
          <span className="tag butter bm-dry-tag">
            <Coin />
            {reward}
          </span>
        )}
        {firstVisit === null ? null : <Tag variant="butter">{firstVisit}</Tag>}
        <Button variant="coral" full onClick={onDone}>
          好
        </Button>
        <button
          type="button"
          className="bm-dry-add-photo"
          data-testid="stamp-dry-add-photo"
          onClick={onAddPhoto}
        >
          新增照片
        </button>
      </Modal>
    </>
  );
}

export function StampDryScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const { session } = useSession();
  const signedIn = session?.onboardingDone === true;
  const reduced = useReducedMotion();
  const visitId = new URLSearchParams(location.search).get('visit');

  const visitQuery = useQuery({
    ...trpc.stamps.visit.queryOptions({ visitId: visitId ?? '' }),
    enabled: signedIn && visitId !== null,
    retry: false,
  });
  const visit = visitQuery.data;

  if (visitId === null) {
    return (
      <Page title="印章乾了" back={false}>
        <p className="muted">找不到這次蓋章。</p>
      </Page>
    );
  }
  if (visit === undefined) {
    return <Page title="印章乾了" back={false} />;
  }
  if (visit.status !== 'counted') {
    return (
      <Page title="印章乾了" back={false}>
        <p className="muted">印章還沒乾。</p>
        <Button variant="line" full onClick={() => void navigate('/')}>
          回地圖
        </Button>
      </Page>
    );
  }

  return (
    <div className="bm-dry-ui" data-visit-id={visit.visitId}>
      <StampDryView
        visit={visit}
        reducedMotion={reduced}
        onDone={() => void navigate('/', { replace: true })}
      />
    </div>
  );
}
