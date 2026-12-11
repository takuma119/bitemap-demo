/**
 * 飯局 (`screens.md` §2): the live state card, members, the chat preview and
 * the share/invite sheets. `meal.changed` invalidates `meals.get`, so joins
 * show up without a reload.
 */
import { type MealMemberView, type MealView } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { onMealDecided } from '../../lib/meal-events';
import { isParity } from '../onboarding/parity';
import {
  Badge,
  Button,
  Creature,
  Field,
  Icon,
  Modal,
  Page,
  RoundButton,
  Skeleton,
  Tag,
  Tile,
  type TagVariant,
} from '../../ui';
import { MealRequests } from './MealRequests';
import { useMeal, useMealIdParam } from './useMeal';
import { decisionPath } from './useDecisionRoute';
import { chatClock } from '../chat/time';

interface StateTag {
  zh: string;
  variant: TagVariant;
  card: string;
}

const STATE_TAGS: Record<MealView['state'], StateTag> = {
  choosing: { zh: '投票中', variant: 'coral', card: 'st-choose' },
  decided: { zh: '已決定', variant: 'leaf', card: 'st-decided' },
  done: { zh: '成局', variant: 'butter', card: 'st-done' },
  expired: { zh: '已過期', variant: 'line', card: '' },
  cancelled: { zh: '已取消', variant: 'line', card: '' },
};

function memberCreature(member: MealMemberView | undefined) {
  if (member === undefined) return null;
  return (
    <Creature species={member.species} colour={member.colour} hat={member.hat} acc={member.acc} />
  );
}

function OptionVoteRow({
  option,
  members,
  disabled,
  onVote,
}: {
  option: MealView['options'][number];
  members: MealMemberView[];
  disabled: boolean;
  onVote: (placeId: string, liked: boolean) => void;
}) {
  const trpc = useTRPC();
  const place = useQuery({ ...trpc.places.get.queryOptions({ id: option.placeId }), retry: false });
  const voterNames = option.voterRefs
    .map((ref) => members.find((member) => member.ref === ref)?.name)
    .filter((name): name is string => name !== undefined);
  return (
    <div className="row">
      <Tile cuisine={place.data?.category ?? 'snack'} />
      <span className="tx">
        <b>{place.data?.name ?? '載入餐廳中…'}</b>
        <small>{option.votes} 票</small>
        {voterNames.length > 0 ? <small>{voterNames.join('、')} 已投票</small> : null}
      </span>
      <Button
        variant={option.myVote ? 'leaf' : 'line'}
        sm
        disabled={disabled}
        onClick={() => onVote(option.placeId, !option.myVote)}
      >
        {option.myVote ? '已投票' : '投票'}
      </Button>
    </div>
  );
}

export function MealScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const id = useMealIdParam();
  const back = useBack('/meals-home');
  const mealQuery = useMeal(id);
  const meal = mealQuery.data;

  const shareParam = new URLSearchParams(location.search).get('share') === '1';
  const [shareOpen, setShareOpen] = useState(shareParam);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [picking, setPicking] = useState(false);
  const [unvotedOnly, setUnvotedOnly] = useState(false);
  const [pickedFriends, setPickedFriends] = useState<string[]>([]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const isHost = meal?.me.role === 'host';

  useEffect(() => {
    if (meal?.state !== 'choosing') return undefined;
    return onMealDecided((event) => {
      if (event.mealId === meal.id)
        void navigate(decisionPath(event.kind, meal.id), { replace: true });
    });
  }, [meal?.id, meal?.state, navigate]);

  const conversationId = meal?.conversationId ?? '';
  const messages = useQuery({
    ...trpc.conversations.messages.queryOptions({ conversationId, limit: 2 }),
    enabled: meal !== undefined,
    retry: false,
  });
  const conversations = useQuery({
    ...trpc.conversations.list.queryOptions({}),
    enabled: meal !== undefined,
    retry: false,
  });

  const friends = useQuery({
    ...trpc.friends.list.queryOptions(),
    enabled: picking,
    retry: false,
  });

  const invalidateMeal = () => {
    if (id === null) return;
    void queryClient.invalidateQueries({ queryKey: trpc.meals.get.queryKey({ id }) });
    void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
  };

  const update = useMutation(
    trpc.meals.update.mutationOptions({
      onSuccess: invalidateMeal,
      onError: (error) => setToast(error.message || '更新失敗，請再試一次'),
    }),
  );
  const decide = useMutation(
    trpc.meals.decideNow.mutationOptions({
      onSuccess: (result) => {
        invalidateMeal();
        if (id !== null) void navigate(decisionPath(result.decision.kind, id), { replace: true });
      },
      onError: (error) => setToast(error.message || '現在不能決定'),
    }),
  );
  const vote = useMutation(
    trpc.meals.vote.mutationOptions({
      onSuccess: () => {
        invalidateMeal();
      },
      onError: (error) => setToast(error.message || '投票失敗'),
    }),
  );
  const invite = useMutation(
    trpc.meals.invite.mutationOptions({
      onSuccess: () => {
        setPicking(false);
        setPickedFriends([]);
        invalidateMeal();
      },
      onError: (error) => setToast(error.message || '邀請失敗'),
    }),
  );
  const createLink = useMutation(
    trpc.meals.createInviteLink.mutationOptions({
      onSuccess: (data) => setShareLink(new URL(data.path, window.location.origin).toString()),
      onError: (error) => setToast(error.message || '無法建立連結'),
    }),
  );

  // `?share=1` (and the first LINE 連結 tap) mints one link; the mutation's
  // own status keeps this from repeating.
  useEffect(() => {
    if (!shareOpen || meal === undefined || createLink.status !== 'idle') return;
    createLink.mutate({ id: meal.id });
  }, [shareOpen, meal, createLink]);

  const copyLink = async () => {
    if (shareLink === null) return;
    try {
      await navigator.clipboard.writeText(shareLink);
      setToast('已複製');
    } catch {
      setToast('無法複製連結');
    }
  };

  const nativeShare = async () => {
    if (shareLink === null || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({ title: meal?.title ?? 'BiteMap 約飯', url: shareLink });
    } catch {
      /* the user cancelled the share sheet */
    }
  };

  if (id === null) {
    return (
      <Page title="飯局" onBack={back}>
        <span className="muted">找不到這個飯局</span>
      </Page>
    );
  }

  if (mealQuery.isError && meal === undefined) {
    return (
      <Page title="飯局" onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  if (meal === undefined) {
    return (
      <Page title="飯局" onBack={back}>
        {mealQuery.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  const stateTag = STATE_TAGS[meal.state];
  const unread =
    conversations.data?.items.find((row) => row.kind === 'meal' && row.mealId === meal.id)
      ?.unread ?? 0;
  const preview = messages.data?.items ?? [];
  const lastPreview = preview[preview.length - 1];
  const memberByName = new Map(meal.members.map((member) => [member.name, member]));
  const candidates = (friends.data?.items ?? []).filter(
    (friend) => !meal.members.some((member) => member.userId === friend.userId),
  );
  const maxVotes = Math.max(0, ...meal.options.map((o) => o.votes));
  const tiedTopCount = maxVotes > 0 ? meal.options.filter((o) => o.votes === maxVotes).length : 0;

  const saveRename = () => {
    const title = renameValue.trim();
    if (title.length === 0) return;
    update.mutate({ id: meal.id, title });
    setRenaming(false);
  };

  const title = isHost ? (
    <span
      className="bm-meal-title"
      role="button"
      tabIndex={0}
      aria-label="重新命名"
      onClick={() => {
        setRenameValue(meal.title);
        setRenaming(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        setRenameValue(meal.title);
        setRenaming(true);
      }}
    >
      {meal.title}
    </span>
  ) : (
    meal.title
  );

  return (
    <Page
      title={title}
      onBack={back}
      foot={
        meal.mode === 'swipe' && meal.state === 'choosing' ? (
          <div className="bm-meal-footer">
            <Button
              variant="coral"
              full
              disabled={!isHost || decide.isPending}
              onClick={() => decide.mutate({ id: meal.id })}
            >
              確認餐廳
            </Button>
            <small>{isHost ? '由發起人確認最終用餐店家' : '由發起人確認最終用餐店家'}</small>
          </div>
        ) : undefined
      }
      right={
        <RoundButton
          label="更多"
          onClick={() => void navigate(`/meal-menu?id=${encodeURIComponent(meal.id)}`)}
        >
          <Icon name="dots" />
        </RoundButton>
      }
    >
      {meal.state === 'cancelled' || meal.state === 'expired' ? (
        <div className="card bm-meal-ended">
          <div className="bm-meal-hero-meta bm-meal-ended-meta">
            <Tag variant={stateTag.variant}>{stateTag.zh}</Tag>
            <span className="bm-meal-when">
              <span className="bm-meal-time">{chatClock(meal.meetAt)}</span>
              <span className="bm-meal-sep" aria-hidden="true">
                ·
              </span>
              <span className="bm-meal-loc">{meal.meet.label}</span>
            </span>
          </div>
          <p className="muted bm-meal-ended-copy">這個飯局已經結束了。</p>
        </div>
      ) : (
        <>
          <div className={`card st bm-meal-hero ${stateTag.card}`}>
            <div className="bm-meal-hero-meta">
              <Tag variant={stateTag.variant}>{stateTag.zh}</Tag>
              {meal.mode === 'swipe' ? (
                <span className="bm-meal-cand-pill">{meal.options.length} 家候選餐廳</span>
              ) : null}
            </div>
            <div className="bm-meal-when">
              <span className="bm-meal-time">{chatClock(meal.meetAt)}</span>
              <span className="bm-meal-sep" aria-hidden="true">
                ·
              </span>
              <span className="bm-meal-loc">{meal.meet.label}</span>
            </div>
            {meal.state === 'choosing' ? (
              <div className="bm-meal-steps" aria-label="飯局進度">
                <span data-step="done">
                  <i>
                    <Icon name="check" />
                  </i>
                  <small>建立飯局</small>
                </span>
                <b />
                <span data-step="current">
                  <i>2</i>
                  <small>餐廳投票</small>
                </span>
                <b />
                <span data-step="next">
                  <i>3</i>
                  <small>確認餐廳</small>
                </span>
              </div>
            ) : null}
            {meal.place !== null ? (
              <div
                className={`bm-meal-place-panel${meal.state === 'done' ? ' is-done' : ''}`}
              >
                <span className="bm-meal-place-eyebrow">
                  {meal.mode === 'fixed' ? '已指定用餐餐廳' : '投票決定的餐廳'}
                </span>
                <span className="bm-meal-place-name">{meal.place.name}</span>
                <div className="bm-meal-place-actions">
                  <Button
                    variant="leaf"
                    sm
                    className="bm-meal-primary-btn"
                    onClick={() =>
                      void navigate(`/map-place?id=${encodeURIComponent(meal.place!.id)}`)
                    }
                  >
                    查看餐廳資訊
                  </Button>
                  {meal.decision?.kind === 'roulette' ? (
                    <Button
                      variant="line"
                      sm
                      onClick={() => void navigate(`/roulette?id=${encodeURIComponent(meal.id)}`)}
                    >
                      再看轉盤
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          <div className="card bm-meal-members-card bm-meal-members">
            <div className="bm-meal-card-head">
              <span className="bm-meal-card-title">
                <b>飯局成員</b>
                <span className="bm-meal-count-pill">{meal.members.length} 人</span>
              </span>
              <button
                type="button"
                className="link bm-meal-manage-btn"
                onClick={() => setPicking(true)}
              >
                管理成員 <Icon name="chev" className="ic-s" />
              </button>
            </div>
            <div className="bm-meal-roster">
              {meal.members.map((member) => (
                <span key={member.ref} className="bm-meal-roster-item">
                  <span className={`bm-meal-avatar-ring${member.me ? ' is-me' : ''}`}>
                    <Creature
                      species={member.species}
                      colour={member.colour}
                      hat={member.hat}
                      acc={member.acc}
                      size={44}
                    />
                  </span>
                  <span className="bm-meal-roster-name">{member.name}</span>
                </span>
              ))}
              {meal.members.length < meal.capacity ? (
                <button
                  type="button"
                  className="bm-meal-roster-btn"
                  onClick={() => setPicking(true)}
                  aria-label="邀請成員"
                >
                  <span className="bm-meal-action-ring">
                    <Icon name="plus" />
                  </span>
                  <span className="bm-meal-roster-name is-muted">邀請</span>
                </button>
              ) : null}
              <button
                type="button"
                className="bm-meal-roster-btn"
                onClick={() => setShareOpen(true)}
                aria-label="LINE 連結"
              >
                <span className="bm-meal-action-ring">
                  <Icon name="link" />
                </span>
                <span className="bm-meal-roster-name is-muted">LINE 連結</span>
              </button>
            </div>
          </div>

          {meal.mode === 'swipe' && meal.state === 'choosing' ? (
            <div className="card bm-meal-options-card">
              <div className="q-h">
                <b>
                  候選餐廳 <small>{meal.options.length} 家</small>
                </b>
                <button
                  type="button"
                  className="bm-option-filter"
                  aria-pressed={unvotedOnly}
                  onClick={() => setUnvotedOnly((value) => !value)}
                >
                  <Icon name="search" />
                  {unvotedOnly ? '顯示全部' : '篩選未投票'}
                </button>
              </div>
              {tiedTopCount >= 2 ? (
                <p className="bm-meal-tie-banner">
                  目前 {tiedTopCount} 家同票平手，確認餐廳將啟動轉盤決定
                </p>
              ) : null}
              <div className="rows flat">
                {meal.options
                  .filter((option) => !unvotedOnly || !option.myVote)
                  .map((option) => (
                    <OptionVoteRow
                      key={option.placeId}
                      option={option}
                      members={meal.members}
                      disabled={vote.isPending}
                      onVote={(placeId, liked) => vote.mutate({ id: meal.id, placeId, liked })}
                    />
                  ))}
              </div>
              <Button
                variant="line"
                full
                onClick={() => void navigate(`/place-picker?meal=${encodeURIComponent(meal.id)}`)}
              >
                ＋ 新增候選餐廳
              </Button>
            </div>
          ) : null}

          {meal.state === 'choosing' ? (
            <button
              type="button"
              className="bm-meal-browse-link is-prominent"
              onClick={() => void navigate(`/choose?id=${encodeURIComponent(meal.id)}`)}
            >
              <span className="tile">
                <Icon name="bowl" />
              </span>
              <span className="bm-meal-browse-copy">
                <b>一起滑</b>
                <small>快速瀏覽候選餐廳資訊</small>
              </span>
              <Icon name="chev" className="bm-meal-browse-chev" />
            </button>
          ) : null}

          {isHost && meal.state !== 'done' ? <MealRequests meal={meal} /> : null}

          <div className="card bm-meal-chat-card">
            <div className="bm-meal-card-head">
              <b>飯局聊天</b>
              <span className="muted bm-chat-time">
                {lastPreview === undefined ? '' : chatClock(lastPreview.createdAt)}
              </span>
            </div>
            {preview.length > 0 ? (
              <div className="bm-meal-chat-preview">
                <div className="chat">
                  {preview.map((message) => {
                    const member = message.mine
                      ? meal.members.find((entry) => entry.me)
                      : memberByName.get(message.senderName ?? '');
                    return (
                      <div key={message.id} className={`msg${message.mine ? ' me' : ''}`}>
                        <span className="n">
                          {memberCreature(member)}
                          {message.mine ? '你' : (message.senderName ?? '')}
                        </span>
                        <span className="bb">{message.body}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="bm-meal-chat-empty">還沒有訊息，先打個招呼吧</p>
            )}
            <Button
              variant="soft"
              full
              sm
              className="bm-meal-chat-btn"
              onClick={() => void navigate(`/meal-chat?id=${encodeURIComponent(meal.id)}`)}
            >
              <Icon name="msg" className="ic-s" />
              打開聊天
              {unread > 0 ? <Badge flat>{unread}</Badge> : null}
            </Button>
          </div>

          {meal.state === 'decided' ? (
            <button
              type="button"
              className="bm-meal-browse-link is-secondary"
              onClick={() => void navigate(`/choose?id=${encodeURIComponent(meal.id)}`)}
            >
              <span className="tile">
                <Icon name="bowl" />
              </span>
              <span className="bm-meal-browse-copy">
                <b>一起滑</b>
                <small>快速瀏覽候選餐廳資訊</small>
              </span>
              <Icon name="chev" className="bm-meal-browse-chev" />
            </button>
          ) : null}
        </>
      )}

      {shareOpen ? (
        <Modal bot animUp className="bm-meal-share">
          <div className="m-hd">
            <button className="rb" aria-label="關閉" onClick={() => setShareOpen(false)}>
              <Icon name="x" />
            </button>
            <div className="hd-t">邀請連結</div>
            <span />
          </div>
          <p className="muted">把連結傳給朋友，他們不用註冊也能一起滑。</p>
          <Field
            readOnly
            id="bm-share-link"
            value={shareLink ?? '正在建立連結…'}
            aria-label="邀請連結"
          />
          <div className="b2">
            <Button variant="coral" disabled={shareLink === null} onClick={() => void copyLink()}>
              複製連結
            </Button>
            <Button
              variant="line"
              disabled={shareLink === null || typeof navigator.share !== 'function'}
              onClick={() => void nativeShare()}
            >
              分享
            </Button>
          </div>
        </Modal>
      ) : null}

      {renaming ? (
        <Modal bot animUp>
          <div className="m-hd">
            <button className="rb" aria-label="關閉" onClick={() => setRenaming(false)}>
              <Icon name="x" />
            </button>
            <div className="hd-t">幫飯局改名</div>
            <span />
          </div>
          <Field
            value={renameValue}
            maxLength={20}
            aria-label="飯局名稱"
            onChange={(event) => setRenameValue(event.target.value)}
          />
          <div className="b2">
            <Button variant="coral" onClick={saveRename}>
              儲存
            </Button>
            <Button variant="line" onClick={() => setRenaming(false)}>
              取消
            </Button>
          </div>
        </Modal>
      ) : null}

      {picking ? (
        <Modal bot animUp>
          <div className="m-hd">
            <button className="rb" aria-label="關閉" onClick={() => setPicking(false)}>
              <Icon name="x" />
            </button>
            <div className="hd-t">邀請朋友</div>
            <span />
          </div>
          <div className="rows">
            {candidates.length === 0 ? (
              <span className="muted">沒有可以邀請的朋友</span>
            ) : (
              candidates.map((friend) => {
                const selected = pickedFriends.includes(friend.userId);
                return (
                  <button
                    key={friend.userId}
                    type="button"
                    className="row"
                    aria-pressed={selected}
                    onClick={() =>
                      setPickedFriends((current) =>
                        current.includes(friend.userId)
                          ? current.filter((entry) => entry !== friend.userId)
                          : [...current, friend.userId],
                      )
                    }
                  >
                    <Creature
                      species={friend.species}
                      colour={friend.colour}
                      hat={friend.hat}
                      acc={friend.acc}
                      size={44}
                    />
                    <span className="tx">
                      <b>{friend.displayName}</b>
                    </span>
                    {selected ? <Icon name="check" /> : null}
                  </button>
                );
              })
            )}
          </div>
          <div className="b2">
            <Button
              variant="coral"
              disabled={pickedFriends.length === 0 || invite.isPending}
              onClick={() => invite.mutate({ id: meal.id, userIds: pickedFriends })}
            >
              邀請
            </Button>
            <Button variant="line" onClick={() => setPicking(false)}>
              取消
            </Button>
          </div>
        </Modal>
      ) : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
