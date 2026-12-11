/** 約飯 (`screens.md` §3): invites, 可加入 and the 飯局與私訊 list. */
import {
  CUISINES,
  type ConversationSummary,
  type MealInviteItem,
  type MealListItem,
} from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { Badge, Button, Creature, Icon, Page, Row, Seg, Tag, Tip, foodIconUrl } from '../../ui';
import { clearMealDraft, readMealDraft, summarizeMealDraft } from '../meals/mealDraft';
import { FriendsScreen } from '../friends/FriendsScreen';
import { confirmInApp } from '../../ui/confirmInApp';
import type { TagVariant } from '../../ui';
import { chatClock, listTime } from './time';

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

interface MealTag {
  zh: string;
  variant: TagVariant;
}

/** `meals.state` → the row tag (`screens.md` §3). */
const MEAL_TAGS: Record<string, MealTag> = {
  choosing: { zh: '投票中', variant: 'coral' },
  decided: { zh: '已決定', variant: 'leaf' },
  done: { zh: '成局', variant: 'butter' },
};

function isDeciding(row: ConversationSummary): boolean {
  return row.mealState === 'choosing' || row.mealState === null;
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

function ConversationRow({
  row,
  now,
  mealChat,
}: {
  row: ConversationSummary;
  now: number;
  mealChat: boolean;
}) {
  const navigate = useNavigate();
  const time = row.lastMessageAt === null ? null : listTime(row.lastMessageAt, now);
  const open = () => {
    if (row.kind === 'dm') {
      void navigate(`/dm?id=${encodeURIComponent(row.id)}`);
      return;
    }
    void navigate(
      `/${mealChat ? 'meal-chat' : 'meal'}?id=${encodeURIComponent(row.mealId ?? row.id)}`,
    );
  };

  if (row.kind === 'dm') {
    const peer = row.peer;
    return (
      <Row
        onClick={open}
        tile={
          peer === null ? (
            <span className="tile" />
          ) : (
            <Creature
              species={peer.species}
              colour={peer.colour}
              hat={peer.hat}
              acc={peer.acc}
              size={44}
            />
          )
        }
        title={row.title}
        subtitle={row.lastMessage?.body}
        end={
          <>
            {row.unread > 0 ? <Badge flat>{row.unread}</Badge> : null}
            {time === null ? null : <span>{time}</span>}
          </>
        }
      />
    );
  }

  const tag = row.mealState === null ? undefined : MEAL_TAGS[row.mealState];
  const preview =
    row.lastMessage === null
      ? undefined
      : row.lastMessage.senderName === null
        ? row.lastMessage.body
        : `${row.lastMessage.senderName}：${row.lastMessage.body}`;
  return (
    <Row
      onClick={open}
      tile={<MealTile deciding={isDeciding(row)} />}
      title={row.title}
      subtitle={preview}
      end={
        <>
          <span className="er">
            {tag === undefined ? null : <Tag variant={tag.variant}>{tag.zh}</Tag>}
            {row.unread > 0 ? <Badge flat>{row.unread}</Badge> : null}
          </span>
          {time === null ? null : <span>{time}</span>}
        </>
      }
    />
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

const CHAT_LIST_PAGE_SIZE = 5;

function ChatPagination({
  page,
  hasNext,
  loading = false,
  fetching = false,
  loadNext,
  onChange,
}: {
  page: number;
  hasNext: boolean;
  loading?: boolean;
  fetching?: boolean;
  loadNext?: () => Promise<boolean>;
  onChange: (page: number) => void;
}) {
  const changePage = (button: HTMLButtonElement, next: number) => {
    if (!button.isConnected || button.closest('.bm-chat-tab[hidden]')) return;
    onChange(next);
    button.closest('.pg-sc')?.scrollTo({ top: 0 });
  };

  return (
    <div className="bm-list-pagination" role="group" aria-label="聊天清單換頁">
      <Button
        variant="line"
        sm
        disabled={page === 0 || loading}
        onClick={(event) => changePage(event.currentTarget, page - 1)}
      >
        上一頁
      </Button>
      <span aria-live="polite">第 {page + 1} 頁</span>
      <Button
        variant="line"
        sm
        disabled={!hasNext || fetching}
        onClick={(event) => {
          const button = event.currentTarget;
          if (loadNext === undefined) changePage(button, page + 1);
          else
            void loadNext().then((loaded) => {
              if (loaded) changePage(button, page + 1);
            });
        }}
      >
        {loading ? '載入中…' : '下一頁'}
      </Button>
    </div>
  );
}

function StrangerMessages({
  enabled,
  now,
  search,
  page,
  onPageChange,
}: {
  enabled: boolean;
  now: number;
  search: string;
  page: number;
  onPageChange: (page: number) => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const inbox = useQuery({ ...trpc.requests.inbox.queryOptions(), enabled, retry: false });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: [['requests', 'inbox']] });
    void queryClient.invalidateQueries({ queryKey: [['friends', 'overview']] });
    void queryClient.invalidateQueries({ queryKey: [['conversations', 'badge']] });
  };
  const accept = useMutation(
    trpc.requests.accept.mutationOptions({
      onSuccess: ({ conversationId }) => {
        invalidate();
        void navigate(`/dm?id=${encodeURIComponent(conversationId)}`);
      },
    }),
  );
  const remove = useMutation(
    trpc.requests.remove.mutationOptions({
      onSuccess: (_data, input) => {
        queryClient.setQueryData(trpc.requests.inbox.queryKey(), (current) =>
          current === undefined
            ? current
            : { items: current.items.filter((item) => item.id !== input.id) },
        );
        invalidate();
      },
    }),
  );
  const query = search.toLocaleLowerCase();
  const items = (inbox.data?.items ?? []).filter((item) =>
    `${item.alias} ${item.body}`.toLocaleLowerCase().includes(query),
  );
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(items.length / CHAT_LIST_PAGE_SIZE) - 1),
  );
  const pageStart = currentPage * CHAT_LIST_PAGE_SIZE;
  if (inbox.isPending) return <Tip>載入陌生訊息中…</Tip>;
  if (inbox.isError && inbox.data === undefined)
    return (
      <Tip className="bm-chat-error">
        <span>陌生訊息載入失敗</span>
        <button type="button" className="link" onClick={() => void inbox.refetch()}>
          重試
        </button>
      </Tip>
    );
  if (items.length === 0)
    return (
      <div className="card bm-chat-empty">
        <span className="muted">{query ? '找不到符合的陌生訊息' : '目前沒有陌生訊息'}</span>
      </div>
    );
  return (
    <>
      {items.slice(pageStart, pageStart + CHAT_LIST_PAGE_SIZE).map((item) => (
        <div className="card" key={item.id}>
          <div className="bm-stranger-message-head">
            <Creature species={item.species} colour={item.colour} hat={item.hat} size={42} />
            <span className="tx">
              <b>{item.alias}</b>
              <small>{item.foodKey === null ? '附近' : `附近 · 想吃${foodZh(item.foodKey)}`}</small>
            </span>
            <small className="muted">{listTime(item.createdAt, now)}</small>
          </div>
          <p className="inset">{item.body}</p>
          <div className="b2">
            <Button
              variant="coral"
              sm
              disabled={accept.isPending}
              onClick={() => accept.mutate({ id: item.id })}
            >
              接受
            </Button>
            <Button
              variant="line"
              sm
              disabled={remove.isPending}
              onClick={() => remove.mutate({ id: item.id })}
            >
              刪除
            </Button>
          </div>
        </div>
      ))}
      <p className="cap">接受前，對方看不到你的名字，也不知道你讀了</p>
      <ChatPagination
        page={currentPage}
        hasNext={pageStart + CHAT_LIST_PAGE_SIZE < items.length}
        onChange={onPageChange}
      />
    </>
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

function JoinableRows({ lat, lng }: { lat: number | null; lng: number | null }) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const joinable = useQuery({
    ...trpc.meals.joinable.queryOptions({ lat: lat ?? 0, lng: lng ?? 0 }),
    enabled: lat !== null && lng !== null,
    retry: false,
  });
  const openDm = useMutation(
    trpc.conversations.openDm.mutationOptions({
      onSuccess: (data) => void navigate(`/dm?id=${encodeURIComponent(data.conversationId)}`),
    }),
  );

  const tables = joinable.data?.tables ?? [];
  const intents = joinable.data?.friendIntents ?? [];
  if (lat === null || lng === null) return <Tip>取得位置後即可查看附近飯局</Tip>;
  if (joinable.isPending) return <Tip>搜尋附近飯局中…</Tip>;
  if (joinable.isError)
    return (
      <Tip>
        附近飯局載入失敗{' '}
        <button type="button" className="link" onClick={() => void joinable.refetch()}>
          重試
        </button>
      </Tip>
    );
  if (tables.length + intents.length === 0) return null;

  return (
    <>
      <div className="sec-t">可加入</div>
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
  const tab = historyOnly
    ? 'meals'
    : requestedView === 'chat' || requestedView === 'chats'
      ? 'chats'
      : requestedView === 'friends'
        ? 'friends'
        : 'meals';
  const [draft, setDraft] = useState(() => readMealDraft());
  const [chatFilter, setChatFilter] = useState<'all' | 'meal' | 'dm' | 'stranger'>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [chatPageIndex, setChatPageIndex] = useState(0);
  const [historyPageIndex, setHistoryPageIndex] = useState(0);
  const scrollPositions = useRef<Record<'meals' | 'chats' | 'friends', number>>({
    meals: 0,
    chats: 0,
    friends: 0,
  });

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

  const chatQuery = chatSearch.trim();
  const list = useInfiniteQuery(
    trpc.conversations.list.infiniteQueryOptions(
      {
        limit: CHAT_LIST_PAGE_SIZE,
        kind: chatFilter === 'meal' || chatFilter === 'dm' ? chatFilter : undefined,
        search: chatQuery || undefined,
      },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled: enabled && tab === 'chats' && chatFilter !== 'stranger',
        retry: false,
      },
    ),
  );
  const strangerInbox = useQuery({
    ...trpc.requests.inbox.queryOptions(),
    enabled: enabled && tab === 'chats',
    retry: false,
  });
  const activeMeals = useQuery({
    ...trpc.meals.listMine.queryOptions({ scope: 'active', limit: 50 }),
    enabled: enabled && tab === 'meals' && !historyOnly,
    retry: false,
  });
  const historyMeals = useInfiniteQuery(
    trpc.meals.listMine.infiniteQueryOptions(
      { scope: 'history', limit: 20 },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled: enabled && tab === 'meals',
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

  const conversationPages = (list.data?.pages ?? []).filter((page) => page.items.length > 0);
  const currentChatPage = Math.min(chatPageIndex, Math.max(0, conversationPages.length - 1));
  const shownRows = conversationPages[currentChatPage]?.items ?? [];
  const nextChatPage = currentChatPage + 1;
  const nextChatPageIsCached = conversationPages[nextChatPage] !== undefined;
  const canGoToNextChatPage = nextChatPageIsCached || list.hasNextPage === true;
  const canGoToNextHistoryPage =
    historyPageIndex < historyPages.length - 1 || historyMeals.hasNextPage === true;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const scroller = document.querySelector<HTMLElement>('.pg-sc');
      if (scroller !== null) scroller.scrollTop = scrollPositions.current[tab];
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab]);

  const changeTab = (next: 'meals' | 'chats' | 'friends') => {
    const scroller = document.querySelector<HTMLElement>('.pg-sc');
    if (scroller !== null) scrollPositions.current[tab] = scroller.scrollTop;
    void navigate(`/meals-home?view=${next === 'chats' ? 'chat' : next}`, { replace: true });
  };

  const changeChatFilter = (next: 'all' | 'meal' | 'dm' | 'stranger') => {
    setChatPageIndex(0);
    setChatFilter(next);
  };

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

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
      <Seg
        options={[
          { value: 'meals', label: '飯局' },
          { value: 'chats', label: '聊天' },
          { value: 'friends', label: '好友' },
        ]}
        value={tab}
        onChange={changeTab}
      />
      <section className="bm-meals-tab" hidden={tab !== 'meals'}>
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
          ) : null}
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
          <div className="card bm-meal-empty">
            <span>目前沒有進行中的飯局</span>
            <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
              <Icon name="plus" className="ic-s" /> 發起約飯
            </Button>
          </div>
        ) : (
          <div className="bm-home-meal-list">
            {activeItems.map((item) => (
              <HomeMealRow key={item.id} item={item} />
            ))}
          </div>
        )}
        <JoinableRows lat={engine?.fix?.lat ?? null} lng={engine?.fix?.lng ?? null} />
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
      <section className="bm-chat-tab" hidden={tab !== 'chats'}>
        <label className="search bm-chat-search" role="search">
          <Icon name="search" className="ic-s" />
          <input
            value={chatSearch}
            onChange={(event) => {
              setChatPageIndex(0);
              setChatSearch(event.target.value);
            }}
            placeholder="搜尋聊天室"
            aria-label="搜尋聊天室"
            maxLength={200}
          />
        </label>
        <Seg
          options={[
            { value: 'all', label: '全部' },
            { value: 'meal', label: '飯局群組' },
            { value: 'dm', label: '好友私訊' },
            {
              value: 'stranger',
              label: (
                <>
                  陌生訊息
                  {(strangerInbox.data?.items.length ?? 0) > 0 ? (
                    <Badge>{strangerInbox.data!.items.length}</Badge>
                  ) : null}
                </>
              ),
            },
          ]}
          value={chatFilter}
          onChange={changeChatFilter}
        />
        {chatFilter === 'stranger' ? (
          <StrangerMessages
            enabled={enabled && tab === 'chats'}
            now={now}
            search={chatQuery}
            page={chatPageIndex}
            onPageChange={setChatPageIndex}
          />
        ) : null}
        {tab === 'chats' && chatFilter !== 'stranger' ? (
          <>
            {(!enabled || list.isPending) && list.data === undefined ? (
              <div className="rows bm-chat-skeleton" aria-hidden="true">
                {[0, 1, 2].map((key) => (
                  <div className="row" key={key}>
                    <span className="bm-skel bm-skel-tile" />
                    <span className="tx">
                      <i className="bm-skel bm-skel-line" />
                      <i className="bm-skel bm-skel-line" />
                    </span>
                  </div>
                ))}
              </div>
            ) : list.isError && list.data === undefined ? (
              <Tip className="bm-chat-error">
                <span>載入失敗，請再試一次</span>
                <button type="button" className="link" onClick={() => void list.refetch()}>
                  重試
                </button>
              </Tip>
            ) : shownRows.length === 0 ? (
              <div className="card bm-chat-empty">
                <span className="muted">
                  {chatSearch.trim() === '' ? '還沒有聊天' : '找不到符合的聊天室'}
                </span>
              </div>
            ) : (
              <div className="rows">
                {shownRows.map((row) => (
                  <ConversationRow key={row.id} row={row} now={now} mealChat={tab === 'chats'} />
                ))}
              </div>
            )}
            {shownRows.length > 0 ? (
              <>
                {list.isFetchNextPageError ? (
                  <Tip className="bm-chat-error">下一頁載入失敗，請再試一次</Tip>
                ) : null}
                <ChatPagination
                  key={`${chatFilter}:${chatQuery}`}
                  page={currentChatPage}
                  hasNext={canGoToNextChatPage}
                  loading={list.isFetchingNextPage}
                  fetching={list.isFetching}
                  loadNext={
                    nextChatPageIsCached
                      ? undefined
                      : async () => {
                          const result = await list.fetchNextPage();
                          return (result.data?.pages[nextChatPage]?.items.length ?? 0) > 0;
                        }
                  }
                  onChange={setChatPageIndex}
                />
              </>
            ) : null}
          </>
        ) : null}
      </section>
      <section className="bm-friends-tab" hidden={tab !== 'friends'}>
        <FriendsScreen embedded />
      </section>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
