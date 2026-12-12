/**
 * 飯局聊天 (`screens.md` §3): the plan band, ETA chips, the realtime transcript
 * shared with 私訊, the quick replies (我到了 claims an arrival through §11.2)
 * and the location button into `precise?meal=…`.
 *
 * Layout: the approved 「Airy Floating Meal Pill」 (Option 3) — a frameless
 * header with a stacked title, a floating collapsible meal card whose compact
 * row carries one live arrival line, and the transcript read as bubbles with
 * the avatar beside the name (the meal variant of `ChatThread`).
 */
import { etaChip, type MealMemberView, type MealView } from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { useViewer } from '../../lib/useViewer';
import { isParity } from '../onboarding/parity';
import { Button, Icon, Page, Scrim, Skeleton, Tile } from '../../ui';
import { ChatThread, type ChatSenderLook, type ChatThreadHandle } from '../chat/ChatThread';
import { arrivalAction } from './arrival-flow';
import { meetClock, meetDayLabel, useNow, useToast } from './meal-shared';
import { EtaChips } from './parts';
import { useMeal, useMealIdParam } from './useMeal';

/** Quick replies that simply post their own text (§3). */
const QUICK_REPLIES = ['等我 5 分', '幫我點', '好啊', '在門口'] as const;

/** How many member fragments fit the card's single arrival line. */
const STATUS_FRAGMENTS = 2;

/** Arrived first, then a small ETA, then 「路上」 — the most useful news first. */
const STATUS_RANK = { arrived: 0, minutes: 1, onTheWay: 2 } as const;

type StatusKind = keyof typeof STATUS_RANK;

interface StatusFragment {
  ref: string;
  kind: StatusKind;
  label: string;
}

/** The one-line arrival summary: 「{name} 已到 ✓ · {name} {n} 分」 (§11.1). */
function statusFragments(members: readonly MealMemberView[], now: number): StatusFragment[] {
  const fragments: StatusFragment[] = [];
  for (const member of members) {
    const chip = etaChip(member, now);
    if (chip.kind === 'none') continue;
    const label =
      chip.kind === 'arrived'
        ? `${member.name} 已到 ✓`
        : chip.kind === 'minutes'
          ? `${member.name} ${chip.minutes} 分`
          : `${member.name} 路上`;
    fragments.push({ ref: member.ref, kind: chip.kind, label });
  }
  return fragments
    .sort((left, right) => STATUS_RANK[left.kind] - STATUS_RANK[right.kind])
    .slice(0, STATUS_FRAGMENTS);
}

/** 「選擇餐廳中」 / 「進行中」 / 「已結束」 under the header title. */
function stateLabelOf(meal: MealView): string {
  if (meal.state === 'choosing') return '選擇餐廳中';
  if (meal.state === 'done' || meal.state === 'cancelled' || meal.state === 'expired') {
    return '已結束';
  }
  return '進行中';
}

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
  const [detailsExpanded, setDetailsExpanded] = useState(false);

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
  const title =
    meal.title.trim() === '' ? (place === null ? '飯局聊天' : `一起吃 ${place.name}`) : meal.title;
  const fragments = statusFragments(meal.members, now);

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
    <div className="pg bm-mc-page">
      <header className="hd bm-mc-hd">
        <button type="button" className="rb bm-mc-rb" data-back aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
        <div className="bm-mc-hd-center">
          <h1 className="bm-mc-title">{title}</h1>
          <span className="bm-mc-sub">
            {meal.members.length} 人群組 · {stateLabelOf(meal)}
          </span>
        </div>
        <button type="button" className="rb bm-mc-rb" aria-label="更多" onClick={openMenu}>
          <Icon name="dots" />
        </button>
      </header>
      {place === null ? null : (
        <section className="plan bm-mc-card">
          <div className="bm-mc-card-main">
            <Tile cuisine={place.category} size="m" iconSize={30} />
            <div className="bm-mc-card-info">
              <h2 className="bm-mc-place">{place.name}</h2>
              <div className="bm-mc-meta">
                {dayLabel} {meetClock(meal.meetAt)} · {meal.members.length} 人 · 步行{' '}
                {place.walkMinFromMeet} 分
              </div>
              <div className="bm-mc-status">
                <span className="bm-mc-dot" aria-hidden="true" />
                {fragments.length === 0 ? (
                  <span>{meal.members.length} 位成員準備中</span>
                ) : (
                  <span className="chips bm-mc-status-chips">
                    {fragments.map((fragment) => (
                      <span key={fragment.ref} className="eta" data-eta-kind={fragment.kind}>
                        {fragment.label}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            </div>
            <div className="bm-mc-card-actions">
              <button
                type="button"
                className="bm-mc-nav"
                onClick={() => void navigate(`/map-nav?meal=${encodeURIComponent(meal.id)}`)}
              >
                導航
              </button>
              <button
                type="button"
                className="bm-mc-toggle"
                aria-expanded={detailsExpanded}
                aria-label={detailsExpanded ? '收合成員動態' : '展開成員動態'}
                onClick={() => setDetailsExpanded((expanded) => !expanded)}
              >
                <Icon name="chev" className="ic-s bm-mc-chev" />
              </button>
            </div>
          </div>
          {detailsExpanded ? (
            <div className="bm-mc-card-drawer">
              <EtaChips members={meal.members} now={now} className="bm-plan-chips" />
            </div>
          ) : null}
        </section>
      )}
      <ChatThread
        ref={threadRef}
        conversationId={meal.conversationId}
        variant="meal"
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
                className="chip sm bm-mc-arrive-chip"
                disabled={claiming}
                onClick={() => void claimArrival(!isGuest)}
              >
                <Icon name="check" className="ic-s" />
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
