/**
 * 匿名食靈卡 / 食靈吃東西 (`screens.md` §3): a stranger's card, resolved from
 * today's ghost id. A ghost with a visible intent can be messaged; one who is
 * only eating cannot be invited. No real identity is ever fetched here.
 */
import { QueryClientContext } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Creature, Icon, Modal, Page, RoundButton, Skeleton, Tag, Tip } from '../../ui';
import { queueIntentToast } from '../map/useMyIntent';
import { colourZh, intentFoodTime, speciesZh, tasteZh, titleZh } from './labels';

interface TrpcErrorLike {
  data?: { code?: string };
}

export function GhostCardScreen() {
  // The shell's provider-free unit tests render this screen without a query
  // client; keep their placeholder instead of throwing.
  const client = useContext(QueryClientContext);
  if (client === undefined) {
    return (
      <Page title="匿名食靈卡" back={false}>
        <p className="muted bm-placeholder">WP 待做</p>
      </Page>
    );
  }
  return <ConnectedGhostCard />;
}

function ConnectedGhostCard() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const goBack = useBack('/');
  const location = useLocation();
  const ghostId = new URLSearchParams(location.search).get('g');
  const { ready, session } = useSession();
  const enabled = ghostId !== null && ready && session !== null && session.onboardingDone;

  const card = useQuery({
    ...trpc.people.ghost.queryOptions({ ghostId: ghostId ?? '' }),
    enabled,
    retry: false,
  });

  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (message === null) return undefined;
    const timer = window.setTimeout(() => setMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [message]);

  const close = useCallback(() => {
    goBack();
  }, [goBack]);

  // A ghost id is only valid for today: when it no longer resolves, close the
  // card and say so instead of showing an error boundary.
  const notFoundRef = useRef(false);
  const cardError = card.error;
  useEffect(() => {
    if (cardError === null || notFoundRef.current) return;
    if ((cardError as TrpcErrorLike | null)?.data?.code !== 'NOT_FOUND') return;
    notFoundRef.current = true;
    queueIntentToast('對方已經離開了');
    close();
  }, [cardError, close]);

  const ghost = card.data;
  return (
    <>
      <Modal bot animUp className="bm-ghost-card">
        {ghost === undefined ? (
          <GhostCardSkeleton isEatOnly={location.pathname === '/ghost-eat'} />
        ) : (
          <div className="bm-ghost-card-body">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
              }}
            >
              <div>
                <h2 className="big-t" style={{ fontSize: 26 }}>
                  {ghost.alias}
                </h2>
                <small className="muted" style={{ fontSize: 13.5 }}>
                  {titleZh(ghost.titleKey)}
                </small>
              </div>
              <RoundButton
                icon="dots"
                label="檢舉或封鎖"
                onClick={() =>
                  void navigate(
                    `/ghost-report?ghost=${encodeURIComponent(ghost.ghostId)}&name=${encodeURIComponent(ghost.alias)}`,
                  )
                }
              />
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <div className="bob">
                <Creature
                  species={ghost.species}
                  colour={ghost.colour}
                  hat={ghost.hat}
                  state={ghost.state}
                  size={128}
                />
              </div>
              <small className="muted">
                {speciesZh(ghost.species)} · {colourZh(ghost.colour)}
              </small>
            </div>

            <div className="chips" style={{ justifyContent: 'center' }}>
              {ghost.tasteTags.map((tag) => (
                <Tag key={tag}>{tasteZh(tag)}</Tag>
              ))}
              {ghost.reliability === null ? null : (
                <Tag variant="leaf">
                  赴約 {ghost.reliability.arrived}/{ghost.reliability.total}
                </Tag>
              )}
              {ghost.sameSchool ? (
                <Tag>
                  <Icon name="cap" className="ic-s" />
                  同校
                </Tag>
              ) : null}
            </div>

            {ghost.intent === null ? (
              <Tip
                icon={
                  <span style={{ color: 'var(--c-sky)', display: 'inline-flex' }}>
                    <Icon name="eye" className="ic-s" />
                  </span>
                }
              >
                <span>對方沒開想約飯，現在不能邀請</span>
              </Tip>
            ) : (
              <>
                <div
                  style={{
                    background: 'var(--c-coral-soft)',
                    color: 'var(--c-coral-text)',
                    border: '1px solid var(--c-coral-line)',
                    borderRadius: 14,
                    padding: '12px 14px',
                    fontWeight: 650,
                    fontSize: 15,
                    display: 'flex',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <Icon name="msg" className="ic-s" />
                  {intentFoodTime(ghost.intent)} · 還差 {ghost.intent.seats} 人
                </div>
                <button
                  type="button"
                  className="b coral full"
                  onClick={() => void navigate(`/wave?g=${encodeURIComponent(ghost.ghostId)}`)}
                >
                  傳訊息
                </button>
                <p className="cap">見面約在店裡 · 對方答應後才看得到彼此的名字</p>
              </>
            )}
          </div>
        )}
      </Modal>
      {message === null ? null : (
        <div className="bm-toast" role="status">
          {message}
        </div>
      )}
    </>
  );
}

/**
 * Layout-matched cold-load placeholder: opens the modal at the loaded card's
 * height so it does not jump when `people.ghost` resolves.
 */
function GhostCardSkeleton({ isEatOnly }: { isEatOnly: boolean }) {
  return (
    <Skeleton className="bm-ghost-card-skel">
      <div className="bm-ghost-skel-head">
        <div className="bm-ghost-skel-title-col">
          <span className="bm-skel bm-ghost-skel-alias" aria-hidden="true" />
          <span className="bm-skel bm-ghost-skel-subtitle" aria-hidden="true" />
        </div>
        <span className="bm-skel bm-ghost-skel-dots" aria-hidden="true" />
      </div>

      <div className="bm-ghost-skel-creature">
        <span className="bm-skel bm-ghost-skel-avatar" aria-hidden="true" />
        <span className="bm-skel bm-ghost-skel-species" aria-hidden="true" />
      </div>

      <div className="bm-ghost-skel-chips">
        <span className="bm-skel bm-ghost-skel-chip" aria-hidden="true" />
        <span className="bm-skel bm-ghost-skel-chip" aria-hidden="true" />
        <span className="bm-skel bm-ghost-skel-chip" aria-hidden="true" />
      </div>

      <span className="bm-skel bm-ghost-skel-banner" aria-hidden="true" />
      {isEatOnly ? null : (
        <>
          <span className="bm-skel bm-ghost-skel-cta" aria-hidden="true" />
          <span className="bm-skel bm-ghost-skel-cap" aria-hidden="true" />
        </>
      )}
    </Skeleton>
  );
}
