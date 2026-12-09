/** 私訊 (`screens.md` §3): plan card, realtime chat, read pointers (WP3.6). */
import { type ConversationGetOutput, type FriendUser } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';
import { Button, Card, Creature, Icon, Page, Skeleton, Tag, Tile, Tip } from '../../ui';
import { ChatThread, type ChatSenderLook } from './ChatThread';
import { chatClock, planDay } from './time';

const SAFETY_TIP = '有人要你加 LINE、轉帳或投資，先小心。可撥 165 反詐騙專線';

interface TrpcErrorLike {
  data?: { code?: string };
}

interface ChatNavState {
  toast?: string;
}

function creatureOf(user: FriendUser | null): ChatSenderLook | null {
  if (user === null) return null;
  return { species: user.species, colour: user.colour, hat: user.hat, acc: user.acc };
}

export function DmScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/meals-home');
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  // A report-block sheet renders this screen as its base and passes the DM as
  // `conversation`; the screen itself uses `id`.
  const conversationId = params.get('id') ?? params.get('conversation');

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = conversationId !== null && session.data != null && session.data.onboardingDone;

  const conversation = useQuery({
    ...trpc.conversations.get.queryOptions({ conversationId: conversationId ?? '' }),
    enabled,
    retry: false,
  });
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled,
    retry: false,
  });

  const [toast, setToast] = useState<string | null>(null);
  const notFoundRef = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const data: ConversationGetOutput | undefined = conversation.data;

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // A hidden or unknown conversation leaves for 約飯 with a toast, not an
  // error boundary.
  const conversationError = conversation.error;
  useEffect(() => {
    if (conversationError === null || notFoundRef.current) return;
    if ((conversationError as TrpcErrorLike | null)?.data?.code !== 'NOT_FOUND') return;
    notFoundRef.current = true;
    const state: ChatNavState = { toast: '找不到這段對話' };
    void navigate('/meals-home', { replace: true, state });
  }, [conversationError, navigate]);

  const sharePlan = async (plan: NonNullable<ConversationGetOutput['plan']>, title: string) => {
    const text = `${plan.placeName} · ${planDay(plan.meetAt, now)} ${chatClock(plan.meetAt)} · 我和 ${title} 的飯局`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if ((error as { name?: string }).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setToast('已複製行程');
    } catch {
      setToast('無法複製行程');
    }
  };

  if (conversationId === null) {
    return (
      <Page title="私訊" onBack={back}>
        <span className="muted">找不到這段對話</span>
      </Page>
    );
  }

  if (conversation.isError && data === undefined) {
    return (
      <Page title="私訊" onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  if (data === undefined) {
    return (
      <Page title="私訊" onBack={back}>
        {conversation.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  const peer = creatureOf(data.peer);
  const myLook: ChatSenderLook | null =
    me.data === undefined
      ? null
      : {
          species: me.data.species,
          colour: me.data.colour,
          hat: me.data.hat,
          acc: me.data.acc,
        };
  const plan = data.plan;
  const openMore = () => {
    if (data.peer === null) return;
    const query = new URLSearchParams({
      user: data.peer.userId,
      name: data.title,
      conversation: conversationId,
    });
    void navigate(`/report-block?${query.toString()}`);
  };

  return (
    <div className="pg">
      <header className="hd dm-hd">
        <button type="button" className="rb" data-back aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
        <div className="dm-c">
          {peer === null ? null : (
            <Creature
              species={peer.species}
              colour={peer.colour}
              hat={peer.hat}
              acc={peer.acc}
              size={36}
            />
          )}
          <span className="dm-n">
            {data.newConnection ? <span className="tag leaf dm-tag">剛認識</span> : null}
            <b>{data.title}</b>
          </span>
        </div>
        {data.peer === null ? (
          <span />
        ) : (
          <button className="rb" aria-label="更多" onClick={openMore}>
            <Icon name="dots" />
          </button>
        )}
      </header>
      <ChatThread
        conversationId={conversationId}
        enabled={enabled}
        mySenderKey={session.data == null ? null : `u:${session.data.userId}`}
        senderOf={(message) => ({
          name: message.senderName ?? (message.mine ? '你' : data.title),
          look: message.mine ? myLook : peer,
        })}
        onLocation={() => void navigate('/precise')}
      >
        {plan === null ? null : (
          <Card state="decided">
            <div className="bm-plan-row">
              {plan.cuisine === null ? null : <Tile cuisine={plan.cuisine} iconSize={32} />}
              <span className="bm-plan-tx">
                <b className="bm-plan-title">
                  {plan.placeName} · {planDay(plan.meetAt, now)} {chatClock(plan.meetAt)}
                </b>
                <small className="muted">
                  你和 {data.peer?.displayName ?? data.title} · {plan.memberCount} 人
                </small>
              </span>
              <Tag variant="leaf" className="bm-plan-tag">
                已決定
              </Tag>
            </div>
            <div className="bm-plan-buttons">
              <Button
                variant="ink"
                sm
                onClick={() => void navigate(`/map-nav?meal=${encodeURIComponent(plan.mealId)}`)}
              >
                出發
              </Button>
              <Button variant="line" sm onClick={() => void sharePlan(plan, data.title)}>
                分享行程
              </Button>
            </div>
          </Card>
        )}
        {data.showSafetyTip ? (
          <Tip
            top
            className="bm-safety-tip"
            icon={
              <span className="bm-safety-shield">
                <Icon name="shield" className="ic-s" />
              </span>
            }
          >
            <span>{SAFETY_TIP}</span>
          </Tip>
        ) : null}
      </ChatThread>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
