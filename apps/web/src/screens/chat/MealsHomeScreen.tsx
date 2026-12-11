/** 約飯 (`screens.md` §3): invites, 可加入 and the meal lists. */
import {
  CUISINES,
  formatHHMM,
  taipeiMinute,
  type MealInviteItem,
  type MealListItem,
} from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Button, Creature, Icon, Page, Row, Tag, Tip, foodIconUrl } from '../../ui';
import { useMyIntent } from '../map/useMyIntent';
import { clearMealDraft, readMealDraft, summarizeMealDraft } from '../meals/mealDraft';
import { confirmInApp } from '../../ui/confirmInApp';
import { chatClock } from './time';

function foodZh(key: string): string {
  if (key === 'any') return '都可以';
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? key;
}

function mealDateTime(at: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
}

interface MealsHomeState {
  toast?: string;
}

/**
 * The meal tile: the users icon while deciding, a food tile once decided.
 * `conversations.list` carries no place cuisine yet, so the decided tile uses
 * the generic food glyph on the leaf surface (decided = leaf, as in v5).
 */
function MealTile({ deciding }: { deciding: boolean }) {
  return deciding ? (
    <span className="tile bm-meal-tile" data-state="deciding">
      <Icon name="users" />
    </span>
  ) : (
    <span className="tile bm-meal-tile" data-state="decided">
      <img className="fi" src={foodIconUrl('noodles')} alt="" draggable={false} />
    </span>
  );
}

function HomeMealRow({ item }: { item: MealListItem }) {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const detail = useQuery({
    ...trpc.meals.get.queryOptions({ id: item.id }),
    enabled: true,
    retry: false,
  });
  const state =
    item.state === 'choosing'
      ? '投票中'
      : item.state === 'decided'
        ? '已決定'
        : item.state === 'done'
          ? '成局'
          : item.state === 'expired'
            ? '已過期'
            : '已取消';
  const members = (detail.data?.members ?? []).slice(0, 3);
  return (
    <button
      type="button"
      className="row bm-home-meal-card"
      onClick={() => void navigate(`/meal?id=${encodeURIComponent(item.id)}`)}
    >
      <span className="bm-home-meal-head">
        <MealTile deciding={item.state === 'choosing'} />
        <span className="tx">
          <b>{item.title}</b>
          <small>
            {mealDateTime(item.meetAt)} · {item.meetLabel}
          </small>
        </span>
        <Tag
          variant={
            item.state === 'choosing'
              ? 'coral'
              : item.state === 'cancelled'
                ? 'solid-coral'
                : item.state === 'expired'
                  ? 'line'
                  : 'leaf'
          }
        >
          {state}
        </Tag>
      </span>
      <span className="bm-home-meal-foot">
        <span>
          <Icon name="pin" className="ic-s" />
          {item.placeName ?? `${detail.data?.options.length ?? 0} 家候選餐廳`}
        </span>
        <span className="bm-home-meal-members" aria-label={`${item.joinedCount} 位成員`}>
          <Icon name="users" className="ic-s" />
          {members.map((member) => (
            <Creature
              key={member.ref}
              species={member.species}
              colour={member.colour}
              hat={member.hat}
              acc={member.acc}
              size={20}
            />
          ))}
          {item.joinedCount} 人
          <Icon name="chev" className="ic-s" />
        </span>
      </span>
    </button>
  );
}

function InviteCard({
  invite,
  pending,
  onRespond,
}: {
  invite: MealInviteItem;
  pending: boolean;
  onRespond: (action: 'accept' | 'decline') => void;
}) {
  const where = invite.placeName ?? invite.meetLabel;
  const note = invite.note === null ? null : `「${invite.note}」`;
  return (
    <div className="card st st-invite bm-meal-invite">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Creature
          species={invite.from.species}
          colour={invite.from.colour}
          hat={invite.from.hat}
          acc={invite.from.acc}
          size={40}
        />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b style={{ fontSize: 16 }}>{invite.from.name} 邀你</b>
          <small className="muted">
            {chatClock(invite.meetAt)} {where}
            {note === null ? '' : ` · ${note}`}
          </small>
        </span>
      </div>
      <div className="b2">
        <Button variant="ink" sm disabled={pending} onClick={() => onRespond('accept')}>
          好啊
        </Button>
        <Button variant="line" sm disabled={pending} onClick={() => onRespond('decline')}>
          這次不了
        </Button>
      </div>
    </div>
  );
}

function JoinableRows({
  lat,
  lng,
  enabled,
  usingFallbackLocation,
}: {
  lat: number;
  lng: number;
  enabled: boolean;
  usingFallbackLocation: boolean;
}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const joinable = useQuery({
    ...trpc.meals.joinable.queryOptions({ lat, lng }),
    enabled,
    retry: false,
  });
  const openDm = useMutation(
    trpc.conversations.openDm.mutationOptions({
      onSuccess: (data) => void navigate(`/dm?id=${encodeURIComponent(data.conversationId)}`),
    }),
  );

  const tables = joinable.data?.tables ?? [];
  const intents = joinable.data?.friendIntents ?? [];

  return (
    <>
      <div className="bm-joinable-head">
        <div className="sec-t">附近可加入</div>
        {usingFallbackLocation ? (
          <button type="button" className="bm-joinable-loc" onClick={() => void navigate('/')}>
            <Icon name="pin" className="ic-s" />
            周邊預設
          </button>
        ) : null}
      </div>
      {joinable.isPending ? (
        <Tip>搜尋附近飯局中…</Tip>
      ) : joinable.isError ? (
        <Tip>
          附近飯局載入失敗{' '}
          <button type="button" className="link" onClick={() => void joinable.refetch()}>
            重試
          </button>
        </Tip>
      ) : tables.length + intents.length === 0 ? (
        <div className="card bm-meal-empty">
          <span>附近暫時沒有開放飯局</span>
          <button type="button" className="link" onClick={() => void navigate('/meal-new')}>
            發起一局開放飯局
          </button>
        </div>
      ) : (
        <div className="rows bm-meal-joinable">
          {tables.map((table) => (
            <Row
              key={table.id}
              onClick={() => void navigate(`/table?id=${encodeURIComponent(table.id)}`)}
              tile={
                <span className="tile">
                  <Icon name="flag" />
                </span>
              }
              title={`${chatClock(table.meetAt)} ${table.meetLabel} · ${table.placeName ?? '見面再決定'}`}
              subtitle={`${table.joinedCount}/${table.capacity} 人${
                table.approvalRequired ? ' · 需要我同意' : ''
              }`}
              end={
                <span className="tag line" style={{ marginLeft: -4 }}>
                  開放飯局
                </span>
              }
            />
          ))}
          {intents.map((intent) => (
            <Row
              key={intent.userId}
              onClick={() => openDm.mutate({ userId: intent.userId })}
              tile={
                <Creature
                  species={intent.species}
                  colour={intent.colour}
                  hat={intent.hat}
                  acc={intent.acc}
                  size={44}
                />
              }
              title={`${intent.name} 想吃${foodZh(intent.foodKey)} · 到 ${chatClock(intent.untilAt)}`}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function MealsHomeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/meals-home');
  const location = useLocation();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;
  const requestedView = new URLSearchParams(location.search).get('view');
  const historyOnly = new URLSearchParams(location.search).get('scope') === 'history';
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const myIntent = useMyIntent(enabled && !historyOnly);
  const profileTown = me.data?.town
    ? { lat: me.data.town.centerLat, lng: me.data.town.centerLng }
    : null;
  const joinableOrigin = engine?.fix ?? profileTown ?? DEFAULT_MAP_CENTER;
  const usingFallbackLocation = engine?.fix === null;
  const [draft, setDraft] = useState(() => readMealDraft());
  const [historyPageIndex, setHistoryPageIndex] = useState(0);

  useEffect(() => {
    if (requestedView === 'chat' || requestedView === 'chats' || requestedView === 'friends') {
      void navigate(`/chat-home?view=${requestedView === 'friends' ? 'friends' : 'chat'}`, {
        replace: true,
      });
    }
  }, [requestedView, navigate]);

  const invites = useQuery({
    ...trpc.meals.invitesForMe.queryOptions({}),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const respond = useMutation(
    trpc.meals.respondInvite.mutationOptions({
      onSuccess: (data, variables) => {
        void queryClient.invalidateQueries({ queryKey: trpc.meals.invitesForMe.queryKey() });
        void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
        if (variables.action === 'accept') {
          void navigate(`/meal?id=${encodeURIComponent(data.mealId)}`);
        }
      },
      onError: (error) => setToast(error.message || '邀請回覆失敗，請再試一次'),
    }),
  );

  const initialToast = (location.state as MealsHomeState | null)?.toast ?? null;
  const [toast, setToast] = useState<string | null>(initialToast);
  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activeMeals = useQuery({
    ...trpc.meals.listMine.queryOptions({ scope: 'active', limit: 50 }),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const historyMeals = useInfiniteQuery(
    trpc.meals.listMine.infiniteQueryOptions(
      { scope: 'history', limit: 20 },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled,
        retry: false,
      },
    ),
  );
  const historyPages = historyMeals.data?.pages ?? [];
  const historyItems = historyPages.flatMap((page) => page.items);
  const historyPageItems = historyPages[historyPageIndex]?.items ?? [];
  const activeItems = (activeMeals.data?.items ?? []).filter(
    (item) => item.state === 'choosing' || item.state === 'decided',
  );
  const canGoToNextHistoryPage =
    historyPageIndex < historyPages.length - 1 || historyMeals.hasNextPage === true;

  if (historyOnly) {
    return (
      <Page title="歷史飯局" tab onBack={back}>
        {historyMeals.isPending ? (
          <Tip>載入歷史飯局中…</Tip>
        ) : historyMeals.isError ? (
          <Tip>
            歷史飯局載入失敗{' '}
            <button type="button" className="link" onClick={() => void historyMeals.refetch()}>
              重試
            </button>
          </Tip>
        ) : historyPageItems.length === 0 ? (
          <div className="card bm-meal-empty">
            <span>目前沒有歷史飯局</span>
          </div>
        ) : (
          <div className="bm-home-meal-list">
            {historyPageItems.map((item) => (
              <HomeMealRow key={item.id} item={item} />
            ))}
          </div>
        )}
        {historyPages.length > 1 || historyMeals.hasNextPage ? (
          <div className="bm-list-pagination" role="group" aria-label="歷史飯局換頁">
            <Button
              variant="line"
              sm
              disabled={historyPageIndex === 0 || historyMeals.isFetchingNextPage}
              onClick={() => setHistoryPageIndex((page) => Math.max(0, page - 1))}
            >
              上一頁
            </Button>
            <span>第 {historyPageIndex + 1} 頁</span>
            <Button
              variant="line"
              sm
              disabled={!canGoToNextHistoryPage || historyMeals.isFetchingNextPage}
              onClick={() => {
                void (async () => {
                  if (historyPageIndex < historyPages.length - 1) {
                    setHistoryPageIndex((page) => page + 1);
                    return;
                  }
                  const result = await historyMeals.fetchNextPage();
                  if (result.data?.pages[historyPageIndex + 1] !== undefined) {
                    setHistoryPageIndex((page) => page + 1);
                  }
                })();
              }}
            >
              {historyMeals.isFetchingNextPage ? '載入中…' : '下一頁'}
            </Button>
          </div>
        ) : null}
      </Page>
    );
  }

  return (
    <Page header={false} tab>
      <div className="mh-top">
        <h1 className="big-t">約飯</h1>
        <div className="bm-mh-actions">
          <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
            <Icon name="plus" className="ic-s" />
            發起約飯
          </Button>
        </div>
      </div>
      <section className="bm-meals-tab">
        <div className="bm-meals-overview">
          {draft !== null ? (
            <div className="bm-meals-overview-card draft">
              <button type="button" onClick={() => void navigate('/meal-new')}>
                <Icon name="edit" />
                <span>
                  <b>約飯草稿</b>
                  <small>
                    {summarizeMealDraft(draft).timeLabel} · {draft.meet?.label ?? '尚未選集合地點'}
                  </small>
                  <small>
                    {summarizeMealDraft(draft).modeLabel} · 已選{' '}
                    {draft.mode === 'fixed'
                      ? draft.place === null
                        ? 0
                        : 1
                      : draft.candidates.length}{' '}
                    家
                  </small>
                </span>
                <b className="bm-meals-overview-count">1</b>
              </button>
              <details className="bm-draft-menu">
                <summary aria-label="草稿更多選項">⋯</summary>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      if (
                        !(await confirmInApp({
                          title: '刪除這份約飯草稿？',
                          confirmLabel: '刪除',
                          destructive: true,
                        }))
                      )
                        return;
                      clearMealDraft();
                      setDraft(null);
                    })();
                  }}
                >
                  刪除草稿
                </button>
              </details>
            </div>
          ) : (
            <button
              type="button"
              className={`bm-meals-overview-card intent${myIntent !== null ? ' active' : ''}`}
              onClick={() => void navigate('/intent')}
            >
              <Icon name="users" />
              <span>
                <b>{myIntent !== null ? '想約飯中' : '想約飯？'}</b>
                <small>
                  {myIntent !== null
                    ? `想吃${foodZh(myIntent.foodKey)} · 到 ${formatHHMM(taipeiMinute(myIntent.untilAt))}`
                    : '發送動態找人吃飯'}
                </small>
              </span>
              <span className="bm-meals-overview-pill">
                {myIntent !== null ? '進行中' : '去設定'}
              </span>
            </button>
          )}
          <button
            type="button"
            className="bm-meals-overview-card history"
            onClick={() => {
              setHistoryPageIndex(0);
              void navigate('/meals-home?scope=history');
            }}
          >
            <Icon name="clock" />
            <span>
              <b>歷史飯局</b>
              <small>查看過去用餐紀錄</small>
            </span>
            <b className="bm-meals-overview-count">
              {historyMeals.data === undefined
                ? historyMeals.isPending
                  ? '…'
                  : 0
                : `${historyItems.length}${historyMeals.hasNextPage ? '+' : ''}`}
            </b>
          </button>
        </div>
        <div className="bm-meals-quick" role="group" aria-label="快速開局">
          <button
            type="button"
            className="bm-meals-quick-btn"
            onClick={() => void navigate('/map-dice')}
          >
            <span className="bm-meals-quick-ic ic-coral">
              <Icon name="dice" />
            </span>
            <b>今天吃什麼</b>
            <small>骰子幫你選</small>
          </button>
          <button
            type="button"
            className="bm-meals-quick-btn"
            onClick={() => void navigate('/intent')}
          >
            <span className="bm-meals-quick-ic ic-butter">
              <Icon name="flag" />
            </span>
            <b>想約飯廣播</b>
            <small>揪附近好友</small>
          </button>
          <button type="button" className="bm-meals-quick-btn" onClick={() => void navigate('/')}>
            <span className="bm-meals-quick-ic ic-leaf">
              <Icon name="map" />
            </span>
            <b>逛逛地圖</b>
            <small>探索周邊店</small>
          </button>
        </div>
        <div className="sec-t">
          進行中的飯局 <span>{activeItems.length} 場</span>
        </div>
        {activeMeals.isPending ? (
          <Tip>載入飯局中…</Tip>
        ) : activeMeals.isError ? (
          <Tip>
            飯局載入失敗，請再試一次{' '}
            <button type="button" className="link" onClick={() => void activeMeals.refetch()}>
              重試
            </button>
          </Tip>
        ) : activeItems.length === 0 ? (
          <div className="card bm-meal-empty-hero">
            <Creature
              species={me.data?.species ?? 'bun'}
              colour={me.data?.colour ?? 'orig'}
              size={54}
            />
            <b>還沒開局？揪朋友吃頓飯吧</b>
            <small className="muted">挑幾家候選餐廳，大家一起投票決定吃什麼</small>
            <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
              <Icon name="plus" className="ic-s" />
              發起約飯
            </Button>
          </div>
        ) : (
          <div className="bm-home-meal-list">
            {activeItems.map((item) => (
              <HomeMealRow key={item.id} item={item} />
            ))}
          </div>
        )}
        <JoinableRows
          lat={joinableOrigin.lat}
          lng={joinableOrigin.lng}
          enabled={enabled && !historyOnly}
          usingFallbackLocation={usingFallbackLocation}
        />
        {invites.isPending ? <Tip>載入飯局邀請中…</Tip> : null}
        {invites.isError ? (
          <Tip>
            飯局邀請載入失敗{' '}
            <button type="button" className="link" onClick={() => void invites.refetch()}>
              重試
            </button>
          </Tip>
        ) : null}
        {(invites.data?.items ?? []).length === 0 ? null : (
          <>
            <div className="sec-t">飯局邀請</div>
            {(invites.data?.items ?? []).map((invite) => (
              <InviteCard
                key={invite.inviteId}
                invite={invite}
                pending={respond.isPending && respond.variables?.inviteId === invite.inviteId}
                onRespond={(action) => respond.mutate({ inviteId: invite.inviteId, action })}
              />
            ))}
          </>
        )}
      </section>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
