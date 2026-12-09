/**
 * 飯局聊天 (`screens.md` §3): the plan band, ETA chips, the realtime transcript
 * shared with 私訊, the quick replies (我到了 claims an arrival through §11.2)
 * and the location button into `precise?meal=…`.
 */
import { useMutation } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { useViewer } from '../../lib/useViewer';
import { isParity } from '../onboarding/parity';
import { Button, Icon, Page, Scrim, Skeleton, Tag, Tile } from '../../ui';
import { ChatThread, type ChatSenderLook, type ChatThreadHandle } from '../chat/ChatThread';
import { arrivalAction } from './arrival-flow';
import { meetClock, meetDayLabel, useNow, useToast } from './meal-shared';
import { EtaChips } from './parts';
import { useMeal, useMealIdParam } from './useMeal';

/** Quick replies that simply post their own text (§3). */
const QUICK_REPLIES = ['等我 5 分', '幫我點', '好啊', '在門口'] as const;

function lookOf(member: ChatSenderLook): ChatSenderLook {
  return { species: member.species, colour: member.colour, hat: member.hat, acc: member.acc };
}

export function MealChatScreen(): ReactNode {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const navigate = useNavigate();
  const viewer = useViewer();
  const paramId = useMealIdParam();
  const mealId = paramId ?? (viewer.kind === 'guest' ? viewer.mealId : null);
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const mealQuery = useMeal(mealId);
  const now = useNow();
  const { toast, showToast } = useToast();
  const threadRef = useRef<ChatThreadHandle | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [claiming, setClaiming] = useState(false);

  const claim = useMutation(trpc.meals.claimArrival.mutationOptions());

  const meal = mealQuery.data;
  const mealMembers = meal?.members;
  const membersByRef = useMemo(
    () => new Map((mealMembers ?? []).map((member) => [member.ref, member])),
    [mealMembers],
  );

  if (mealId === null || (mealQuery.isError && meal === undefined)) {
    return (
      <Page title="飯局聊天" onBack={back}>
        <span className="muted">找不到飯局</span>
      </Page>
    );
  }

  if (meal === undefined) {
    return (
      <Page title="飯局聊天" onBack={back}>
        {mealQuery.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  const place = meal.place;
  const meMember = meal.members.find((member) => member.me);
  const myLook = meMember === undefined ? null : lookOf(meMember);
  const isGuest = meal.me.isGuest;

  const mineOf = (message: { mine: boolean; senderKey: string | null }): boolean =>
    message.mine || message.senderKey === meal.me.ref;

  /** Push a fresh browser fix into presence so claimArrival sees it (§11.2). */
  const pushFreshFix = async (): Promise<void> => {
    if (typeof navigator === 'undefined' || navigator.geolocation === undefined) return;
    const position = await new Promise<GeolocationPosition | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (value) => resolve(value),
        () => resolve(null),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 },
      );
    });
    if (position === null) return;
    try {
      await trpcClient.presence.update.mutate({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
        heading: position.coords.heading,
        speed: position.coords.speed,
        at: Math.round(position.timestamp),
      });
    } catch {
      // A 429 is fine: the server keeps the last fix it accepted.
    }
  };

  const claimArrival = async (withFix: boolean): Promise<void> => {
    if (claiming) return;
    setClaiming(true);
    try {
      if (withFix) await pushFreshFix();
      const result = await claim.mutateAsync({ id: meal.id });
      const action = arrivalAction(result);
      if (action.kind === 'accepted') {
        setConfirmOpen(false);
      } else if (action.kind === 'confirm') {
        threadRef.current?.send(action.message);
        setConfirmOpen(true);
      } else if (action.kind === 'toast') {
        showToast(action.message);
      }
    } catch {
      showToast('報到失敗，請再試一次');
    } finally {
      setClaiming(false);
    }
  };

  const openMenu = () => {
    void navigate(`/meal-menu?id=${encodeURIComponent(meal.id)}`);
  };
  const openLocation = () => {
    void navigate(`/precise?meal=${encodeURIComponent(meal.id)}`);
  };

  const dayLabel = place === null ? null : meetDayLabel(meal.meetAt, now);

  return (
    <div className="pg">
      <header className="hd">
        <button type="button" className="rb" data-back aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
        <div className="hd-t">{place === null ? meal.title : `一起吃 ${place.name}`}</div>
        <button className="rb" aria-label="更多" onClick={openMenu}>
          <Icon name="dots" />
        </button>
      </header>
      {place === null ? null : (
        <div className="plan">
          <div className="plan-r1">
            <Tile cuisine={place.category} size="m" iconSize={28} />
            <h2 className="big-t">{place.name}</h2>
            <Tag variant="solid-leaf">
              <Icon name="check" className="ic-s" />
              已決定
            </Tag>
          </div>
          <div className="plan-r2">
            <span>
              {dayLabel} {meetClock(meal.meetAt)} · {meal.members.length} 人 · 步行{' '}
              {place.walkMinFromMeet} 分
            </span>
            <Button
              variant="ink"
              sm
              onClick={() => void navigate(`/map-nav?meal=${encodeURIComponent(meal.id)}`)}
            >
              <Icon name="turn" className="ic-s" />
              導航
            </Button>
          </div>
          <EtaChips members={meal.members} now={now} className="bm-plan-chips" />
        </div>
      )}
      <ChatThread
        ref={threadRef}
        conversationId={meal.conversationId}
        mySenderKey={meal.me.ref}
        isMine={mineOf}
        senderOf={(message) => {
          if (mineOf(message)) return { name: '你', look: myLook };
          const member =
            message.senderKey === null ? undefined : membersByRef.get(message.senderKey);
          if (member === undefined) return { name: '已離開的成員', look: null };
          return { name: member.name, look: lookOf(member) };
        }}
        systemLeaf={(message) => message.kind === 'system' && message.body.endsWith('到了')}
        onLocation={isGuest ? null : openLocation}
        scrollerClassName="bm-meal-chat-sc"
        aboveComposer={
          <div className="sugg">
            {meal.state === 'choosing' ? null : (
              <button
                type="button"
                className="chip sm"
                disabled={claiming}
                onClick={() => void claimArrival(!isGuest)}
              >
                <span style={{ color: 'var(--c-leaf)', display: 'inline-flex' }}>
                  <Icon name="check" className="ic-s" />
                </span>
                我到了
              </button>
            )}
            {QUICK_REPLIES.map((text) => (
              <button
                key={text}
                type="button"
                className="chip sm"
                onClick={() => threadRef.current?.send(text)}
              >
                {text}
              </button>
            ))}
          </div>
        }
      />
      {confirmOpen ? (
        <>
          <Scrim onClick={() => setConfirmOpen(false)} />
          <div
            className="modal notab bot anim-up bm-arrival-confirm"
            role="dialog"
            aria-label="確認到達"
          >
            <h2 className="big-t" style={{ fontSize: 22 }}>
              定位顯示你還沒到 {place?.name ?? '餐廳'}
            </h2>
            <p className="muted" style={{ fontSize: 14 }}>
              靠近一點再試一次，或當作一般訊息告訴大家。
            </p>
            <Button variant="ink" full disabled={claiming} onClick={() => void claimArrival(true)}>
              重新定位
            </Button>
            <Button variant="line" full onClick={() => setConfirmOpen(false)}>
              好
            </Button>
          </div>
        </>
      ) : null}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
