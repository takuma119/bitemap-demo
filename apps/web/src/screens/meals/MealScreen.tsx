/**
 * 飯局 (`screens.md` §2) in the G1 editorial shell (暖紙報刊感): the running
 * header, the vote board, the decided restaurant and the chat bar. The visual
 * pieces live in `MealG1Board`; this screen owns the queries, mutations and
 * sheets. `meal.changed` invalidates `meals.get`, so joins show up without a
 * reload.
 */
import { type MealView } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { onMealDecided } from '../../lib/meal-events';
import { useTRPC } from '../../lib/trpc';
import { Button, Creature, Field, Icon, Modal, Page, RoundButton, Skeleton } from '../../ui';
import { isParity } from '../onboarding/parity';
import { MealG1ChatBar, MealG1Header, MealG1VoteBoard } from './MealG1Board';
import { MealRequests } from './MealRequests';
import { decisionPath } from './useDecisionRoute';
import { useMeal, useMealIdParam } from './useMeal';
import './meal-g1.css';

const STATE_LABELS: Record<MealView['state'], string> = {
  choosing: '投票中',
  decided: '已決定',
  done: '成局',
  expired: '已過期',
  cancelled: '已取消',
};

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
  // The leading restaurant's name, reported by the board for the footer caption.
  const [leaderName, setLeaderName] = useState<string | null>(null);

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

  const statusKind = meal.state === 'cancelled' || meal.state === 'expired' ? 'ended' : meal.state;
  const ended = statusKind === 'ended';
  const unread =
    conversations.data?.items.find((row) => row.kind === 'meal' && row.mealId === meal.id)
      ?.unread ?? 0;
  const preview = messages.data?.items ?? [];
  const lastPreview = preview[preview.length - 1];
  const candidates = (friends.data?.items ?? []).filter(
    (friend) => !meal.members.some((member) => member.userId === friend.userId),
  );
  const maxVotes = Math.max(0, ...meal.options.map((o) => o.votes));
  const tiedTopCount = maxVotes > 0 ? meal.options.filter((o) => o.votes === maxVotes).length : 0;
  const voting = meal.mode === 'swipe' && meal.state === 'choosing';

  const saveRename = () => {
    const title = renameValue.trim();
    if (title.length === 0) return;
    update.mutate({ id: meal.id, title });
    setRenaming(false);
  };

  return (
    <div className="pg bm-ml-page">
      <header className="bm-ml-nav">
        <button type="button" className="rb" data-back aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
        <RoundButton
          label="更多"
          onClick={() => void navigate(`/meal-menu?id=${encodeURIComponent(meal.id)}`)}
        >
          <Icon name="dots" />
        </RoundButton>
      </header>

      <div className="bm-ml-sc">
        <MealG1Header
          meal={meal}
          isHost={isHost}
          statusLabel={STATE_LABELS[meal.state]}
          statusKind={statusKind}
          onRenameClick={() => {
            setRenameValue(meal.title);
            setRenaming(true);
          }}
          onInviteClick={() => setPicking(true)}
          onShareClick={() => setShareOpen(true)}
        />

        {ended ? (
          <div className="bm-ml-board">
            <div className="bm-ml-decided">
              <p className="muted">這個飯局已經結束了。</p>
            </div>
          </div>
        ) : (
          <>
            {voting ? (
              <MealG1VoteBoard
                meal={meal}
                unvotedOnly={unvotedOnly}
                onToggleUnvoted={() => setUnvotedOnly((value) => !value)}
                votePending={vote.isPending}
                onVote={(placeId, liked) => vote.mutate({ id: meal.id, placeId, liked })}
                onSwipeBrowse={() => void navigate(`/choose?id=${encodeURIComponent(meal.id)}`)}
                onAddPlace={() =>
                  void navigate(`/place-picker?meal=${encodeURIComponent(meal.id)}`)
                }
                onLeaderNameChange={setLeaderName}
              />
            ) : null}

            {meal.place !== null ? (
              <section className="bm-ml-board">
                <div className="bm-ml-decided">
                  <span className="bm-ml-decided-eyebrow">
                    {meal.mode === 'fixed' ? '已指定用餐餐廳' : '投票決定的餐廳'}
                  </span>
                  <span className="bm-ml-decided-name">{meal.place.name}</span>
                  <div className="bm-ml-decided-actions">
                    <Button
                      variant="leaf"
                      sm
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
              </section>
            ) : null}

            {isHost && meal.state !== 'done' ? <MealRequests meal={meal} /> : null}

            <MealG1ChatBar
              meal={meal}
              lastMessage={lastPreview}
              unread={unread}
              onOpenChat={() => void navigate(`/meal-chat?id=${encodeURIComponent(meal.id)}`)}
            />
          </>
        )}
      </div>

      {voting ? (
        <footer className="bm-ml-footer">
          <button
            type="button"
            className="bm-ml-cta"
            disabled={!isHost || decide.isPending}
            onClick={() => decide.mutate({ id: meal.id })}
          >
            確認餐廳
          </button>
          <p className="bm-ml-cta-cap">
            {tiedTopCount >= 2
              ? `目前 ${tiedTopCount} 家同票平手 · 確認後將啟動轉盤決定`
              : leaderName !== null
                ? `目前「${leaderName}」領先 · 發起人可隨時定案`
                : '由發起人確認最終用餐店家'}
          </p>
        </footer>
      ) : null}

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
    </div>
  );
}
