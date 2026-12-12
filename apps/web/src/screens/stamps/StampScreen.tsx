/**
 * 蓋章 (`screens.md` stamp): the ink dries until the dwell finishes, then the
 * watcher moves on to `stamp-dry`. 寫一句留言 opens the comment sheet and
 * 乾了叫我 lets the user walk away and still be told.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CUISINES, formatHHMM, taipeiMinute, type StampsVisitOutput } from '@bitemap/shared';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { playSfx } from '../../lib/audio';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC } from '../../lib/trpc';
import { Bang, Button, Field, Icon, Modal, Page, Scrim } from '../../ui';
import { foodIconUrl } from '../../ui';
import { ProgressRing } from './ProgressRing';
import { gearStripText, ringFraction, visitNumberLabel } from './stampCopy';
import { stampQuickChips } from './stampQuickChips';
import { useServerNow } from './useServerNow';
import { markNotifyWhenCounted, recordVisit } from './visitStore';

const STAMP_RING_RADIUS = 75;
const COMMENT_MAX = 30;

function cuisineZh(key: string): string {
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? '';
}

export interface StampViewProps {
  visit: StampsVisitOutput;
  now: number;
  onComment: () => void;
  onNotify: () => void;
  busy?: boolean;
}

/** The drying card; the RTL tests only need the copy and the ring. */
export function StampView({
  visit,
  now,
  onComment,
  onNotify,
  busy = false,
}: StampViewProps): ReactNode {
  const fraction = ringFraction(now, visit.arrivedAt, visit.dwellMs);
  const strip = gearStripText(
    visit.gear,
    cuisineZh(visit.category),
    visit.distinctPlaces,
    visit.status === 'dwelling',
    visit.firstVisit,
  );
  return (
    <>
      <Scrim />
      <Modal notab bot animUp className="bm-stamp-card">
        <div className="bm-stamp-art">
          <ProgressRing
            fraction={fraction}
            size={168}
            radius={STAMP_RING_RADIUS}
            filClassName="ring-p"
          />
          <span className="bm-stamp-puck">
            <img src={foodIconUrl(visit.category)} alt="" width={76} height={76} />
          </span>
        </div>
        <h2 className="big-t bm-stamp-title">
          <Bang>蓋章！</Bang>
        </h2>
        <p className="muted bm-stamp-meta">
          {visit.placeName} · {formatHHMM(taipeiMinute(visit.arrivedAt))} ·{' '}
          {visitNumberLabel(visit.firstVisit, visit.visitNumber)}
        </p>
        <div className="bm-stamp-drying">
          <i className="dot ink-dot" style={{ background: 'var(--c-coral-hi)' }} />
          墨水晾乾中
        </div>
        {strip === null ? null : (
          <div className="bm-stamp-gear">
            <img src={foodIconUrl(visit.category)} alt="" width={22} height={22} />
            <span>{strip}</span>
          </div>
        )}
        <div className="b2 bm-stamp-actions">
          <Button variant="coral" disabled={busy} onClick={onComment}>
            寫一句留言
          </Button>
          <Button variant="line" disabled={busy} onClick={onNotify}>
            乾了叫我
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function StampScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const signedIn = session?.onboardingDone === true;
  const reduced = useReducedMotion();
  const now = useServerNow(reduced);
  const visitId = new URLSearchParams(location.search).get('visit');
  const [commentOpen, setCommentOpen] = useState(false);
  const [text, setText] = useState('');

  const visitQuery = useQuery({
    ...trpc.stamps.visit.queryOptions({ visitId: visitId ?? '' }),
    enabled: signedIn && visitId !== null,
    retry: false,
  });
  const visit = visitQuery.data;

  const notify = useMutation(
    trpc.stamps.notifyWhenCounted.mutationOptions({
      onSuccess: () => {
        if (visitId !== null) markNotifyWhenCounted(visitId);
        void navigate('/', { replace: true });
      },
    }),
  );
  const comment = useMutation(
    trpc.stamps.comment.mutationOptions({
      onSuccess: () => {
        setCommentOpen(false);
        setText('');
        void queryClient.invalidateQueries({
          queryKey: trpc.stamps.visit.queryKey({ visitId: visitId ?? '' }),
        });
        void queryClient.invalidateQueries({ queryKey: [['me', 'get']] });
        void queryClient.invalidateQueries({ queryKey: [['bites', 'summary']] });
      },
    }),
  );

  const stampedRef = useRef<string | null>(null);
  useEffect(() => {
    if (visit === undefined || visit.status !== 'dwelling') return;
    if (stampedRef.current === visit.visitId) return;
    stampedRef.current = visit.visitId;
    playSfx('stamp');
  }, [visit]);

  const counted = visit?.status === 'counted';
  useEffect(() => {
    if (!counted || visitId === null) return;
    void navigate(`/stamp-dry?visit=${encodeURIComponent(visitId)}`, { replace: true });
  }, [counted, visitId, navigate]);

  if (visitId === null) {
    return (
      <Page title="蓋章" back={false}>
        <p className="muted">找不到這次蓋章。</p>
      </Page>
    );
  }
  if (visit === undefined) {
    return <Page title="蓋章" back={false} />;
  }
  if (visit.status === 'voided' || visit.status === 'skipped') {
    return (
      <Page title="蓋章" back={false}>
        <p className="muted">這次蓋章已經結束了。</p>
        <Button variant="line" full onClick={() => void navigate('/')}>
          回地圖
        </Button>
      </Page>
    );
  }
  if (counted) return null;

  return (
    <div className="bm-stamp-ui" data-visit-id={visit.visitId}>
      <StampView
        visit={visit}
        now={now}
        busy={notify.isPending}
        onComment={() => {
          recordVisit(visit);
          setCommentOpen(true);
        }}
        onNotify={() => notify.mutate({ visitId: visit.visitId })}
      />
      {commentOpen ? (
        <Modal bot animUp className="bm-comment-sheet">
          <div className="m-hd">
            <button
              type="button"
              className="rb"
              aria-label="關閉"
              onClick={() => setCommentOpen(false)}
            >
              <Icon name="x" />
            </button>
            <div className="hd-t">寫一句留言</div>
            <span />
          </div>
          <div className="chips bm-quick-chips">
            {stampQuickChips(visit.category).map((chip) => (
              <button
                key={chip}
                type="button"
                className={chip === text ? 'chip on' : 'chip'}
                data-testid="stamp-comment-chip"
                onClick={() => setText(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
          <Field
            value={text}
            maxLength={COMMENT_MAX}
            placeholder="這家店的一句話"
            onChange={(event) => setText(event.target.value)}
          />
          <div className="bm-comment-count">
            {text.length}/{COMMENT_MAX}
          </div>
          {counted ? null : <p className="muted">印章乾了才能留言</p>}
          <Button
            variant="coral"
            full
            disabled={!counted || text.trim().length === 0 || comment.isPending}
            onClick={() => comment.mutate({ visitId: visit.visitId, text: text.trim() })}
          >
            送出
          </Button>
        </Modal>
      ) : null}
    </div>
  );
}
