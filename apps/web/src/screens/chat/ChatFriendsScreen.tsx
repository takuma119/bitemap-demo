/**
 * 聊天與好友 (`screens.md` §3): the chat list and the embedded friends screen.
 * Chat home follows the approved Option 2 concept 「飯局優先 · 卡片分層」: meal
 * groups ride a horizontal card rail above an elevated white drawer that holds
 * the DM list and the stranger greetings.
 */
import { CUISINES, type ConversationSummary } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Creature, Icon, Page, Tag, Tip, foodIconUrl } from '../../ui';
import type { TagVariant } from '../../ui';
import { FriendsScreen } from '../friends/FriendsScreen';
import { listTime } from './time';

function foodZh(key: string): string {
  if (key === 'any') return '都可以';
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? key;
}

interface ChatFriendsState {
  toast?: string;
}

interface MealTag {
  zh: string;
  variant: TagVariant;
}

/** `meals.state` → the card band's status pill (`screens.md` §3). */
const MEAL_TAGS: Record<string, MealTag> = {
  choosing: { zh: '投票中', variant: 'solid-coral' },
  decided: { zh: '已決定', variant: 'solid-leaf' },
  done: { zh: '成局', variant: 'butter' },
};

/** The rail cycles BiteMap's warm cuisine tints when a title names no cuisine. */
const BAND_CUISINES = ['ramen', 'noodles', 'bento', 'curry'] as const;

/**
 * The band's tint and glyph. `conversations.list` carries no place cuisine, so
 * a title that names one wins and the rest cycle through the warm tints.
 */
function mealBandCuisine(row: ConversationSummary, index: number): string {
  for (const cuisine of CUISINES) {
    if (row.title.includes(cuisine.zh)) return cuisine.key;
  }
  return BAND_CUISINES[index % BAND_CUISINES.length] ?? 'ramen';
}

function messagePreview(row: ConversationSummary): string {
  if (row.lastMessage === null) return '還沒有訊息，先打聲招呼吧';
  const sender = row.lastMessage.senderName;
  return sender === null ? row.lastMessage.body : `${sender}：${row.lastMessage.body}`;
}

/** One meal group on the horizontal rail: tinted band, title, preview, footer. */
function MealCard({ row, index, now }: { row: ConversationSummary; index: number; now: number }) {
  const navigate = useNavigate();
  const cuisine = mealBandCuisine(row, index);
  const state = row.mealState ?? 'choosing';
  const tag = MEAL_TAGS[state];
  const time = row.lastMessageAt === null ? null : listTime(row.lastMessageAt, now);
  const meta = state === 'choosing' ? '飯局群組 · 投票中' : '飯局群組';
  return (
    <button
      type="button"
      className="bm-chat2-meal-card"
      onClick={() => void navigate(`/meal-chat?id=${encodeURIComponent(row.mealId ?? row.id)}`)}
    >
      <span className="bm-chat2-meal-band" data-cuisine={cuisine}>
        <img className="fi" src={foodIconUrl(cuisine)} alt="" draggable={false} />
        <span className="bm-chat2-meal-when">{time ?? '進行中'}</span>
        {tag === undefined ? null : (
          <Tag variant={tag.variant} className="bm-chat2-meal-tag">
            {tag.zh}
          </Tag>
        )}
      </span>
      <span className="bm-chat2-meal-body">
        <b className="bm-chat2-meal-title">{row.title}</b>
        <span className="bm-chat2-meal-msg">{messagePreview(row)}</span>
        <span className="bm-chat2-meal-foot">
          <span className="bm-chat2-meal-meta">
            {meta}
            {time === null ? '' : ` · ${time}`}
          </span>
          {row.unread > 0 ? <span className="bm-chat2-unread">{row.unread}</span> : null}
        </span>
      </span>
    </button>
  );
}

/** Two skeleton cards in the rail's proportions while the meal query runs. */
function MealCardSkeleton() {
  return (
    <span className="bm-chat2-meal-card bm-chat2-skel-card" aria-hidden="true">
      <span className="bm-skel bm-chat2-skel-band" />
      <span className="bm-chat2-skel-body">
        <i className="bm-skel bm-chat2-skel-line" />
        <i className="bm-skel bm-chat2-skel-msg" />
        <i className="bm-skel bm-chat2-skel-line bm-chat2-skel-line-short" />
      </span>
    </span>
  );
}

/** One hairline-separated DM row inside the white drawer. */
function DmRow({ row, now }: { row: ConversationSummary; now: number }) {
  const navigate = useNavigate();
  const peer = row.peer;
  const time = row.lastMessageAt === null ? null : listTime(row.lastMessageAt, now);
  return (
    <button
      type="button"
      className="bm-chat2-dm-row"
      onClick={() => void navigate(`/dm?id=${encodeURIComponent(row.id)}`)}
    >
      <span className="bm-chat2-dm-av">
        {peer === null ? null : (
          <Creature
            species={peer.species}
            colour={peer.colour}
            hat={peer.hat}
            acc={peer.acc}
            size={44}
          />
        )}
      </span>
      <span className="bm-chat2-dm-tx">
        <b className="bm-chat2-dm-name">{row.title}</b>
        <span className="bm-chat2-dm-preview">{row.lastMessage?.body ?? '開始聊聊吧'}</span>
      </span>
      <span className="bm-chat2-dm-end">
        {time === null ? null : <span className="bm-chat2-dm-time">{time}</span>}
        {row.unread > 0 ? <span className="bm-chat2-unread">{row.unread}</span> : null}
      </span>
    </button>
  );
}

function DmSkeleton() {
  return (
    <div className="bm-chat2-dm-list" aria-hidden="true">
      {[0, 1, 2, 3].map((key) => (
        <div className="bm-chat2-dm-row" key={key}>
          <span className="bm-skel bm-chat2-skel-av" />
          <span className="bm-chat2-dm-tx">
            <i className="bm-skel bm-chat2-skel-line" />
            <i className="bm-skel bm-chat2-skel-line bm-chat2-skel-line-short" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Mouse drags only take over the meal rail past this distance (px). */
const MEALS_DRAG_LOCK_PX = 6;

function StrangerMessages({
  enabled,
  now,
  search,
}: {
  enabled: boolean;
  now: number;
  search: string;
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
      {items.map((item) => (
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
    </>
  );
}

export function ChatFriendsScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;
  const requestedView = new URLSearchParams(location.search).get('view');
  const tab: 'chats' | 'friends' = requestedView === 'friends' ? 'friends' : 'chats';
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [drawerTab, setDrawerTab] = useState<'dm' | 'stranger'>('dm');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const scrollPositions = useRef<Record<'chats' | 'friends', number>>({ chats: 0, friends: 0 });
  // Mouse drag-to-scroll for the meal rail (touch scrolling is native pan-x).
  const mealsRailRef = useRef<HTMLDivElement | null>(null);
  const mealsDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    dragged: boolean;
  } | null>(null);
  const suppressMealClickRef = useRef(false);
  const [mealsDragging, setMealsDragging] = useState(false);

  const initialToast = (location.state as ChatFriendsState | null)?.toast ?? null;
  const [toast, setToast] = useState<string | null>(initialToast);
  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const chatQuery = chatSearch.trim();
  const chatsOpen = enabled && tab === 'chats';

  const overview = useQuery({ ...trpc.friends.overview.queryOptions(), enabled, retry: false });
  const friendCount = overview.data?.friendCount ?? 0;

  const meals = useQuery({
    ...trpc.conversations.list.queryOptions({
      limit: 20,
      kind: 'meal',
      search: chatQuery || undefined,
    }),
    enabled: chatsOpen,
    retry: false,
  });
  const mealRows = meals.data?.items ?? [];

  const dms = useInfiniteQuery(
    trpc.conversations.list.infiniteQueryOptions(
      {
        limit: 25,
        kind: 'dm',
        search: chatQuery || undefined,
      },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled: chatsOpen,
        retry: false,
      },
    ),
  );

  const strangerInbox = useQuery({
    ...trpc.requests.inbox.queryOptions(),
    enabled: chatsOpen,
    retry: false,
  });
  const strangerCount = strangerInbox.data?.items.length ?? 0;

  const dmRows = dms.data?.pages.flatMap((page) => page.items) ?? [];

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const scroller = document.querySelector<HTMLElement>('.pg-sc');
      if (scroller !== null) scroller.scrollTop = scrollPositions.current[tab];
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab]);

  const changeTab = (next: 'chats' | 'friends') => {
    const scroller = document.querySelector<HTMLElement>('.pg-sc');
    if (scroller !== null) scrollPositions.current[tab] = scroller.scrollTop;
    if (next === 'chats') setSearchOpen(false);
    void navigate(`/chat-home?view=${next === 'chats' ? 'chat' : 'friends'}`, { replace: true });
  };

  const changeDrawerTab = (next: 'dm' | 'stranger') => {
    setDrawerTab(next);
  };

  const changeSearch = (value: string) => {
    setChatSearch(value);
  };

  const clearSearch = () => {
    changeSearch('');
    if (chatQuery === '') setSearchOpen(false);
    else searchRef.current?.focus();
  };

  const onMealsPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    suppressMealClickRef.current = false;
    // Touch scrolls natively; only mouse/pen pointers need manual dragging.
    if (event.pointerType === 'touch') return;
    if (event.button !== 0) return;
    const element = mealsRailRef.current;
    if (element === null) return;
    mealsDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: element.scrollLeft,
      dragged: false,
    };
  };

  const onMealsPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = mealsDragRef.current;
    const element = mealsRailRef.current;
    if (drag === null || element === null || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.dragged) {
      if (Math.abs(dx) < MEALS_DRAG_LOCK_PX) return;
      drag.dragged = true;
      setMealsDragging(true);
      // Capture only once dragging, so a tap keeps its card as click target.
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Inactive pointer: moves simply stop reaching this element.
      }
    }
    element.scrollLeft = drag.startScrollLeft - dx;
  };

  const onMealsPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = mealsDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    mealsDragRef.current = null;
    if (!drag.dragged) return;
    // Swallow the click that follows a real drag (cleared by that click).
    suppressMealClickRef.current = true;
    setMealsDragging(false);
    try {
      mealsRailRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer already gone (cancelled).
    }
  };

  const onMealsClickCapture = (event: {
    preventDefault: () => void;
    stopPropagation: () => void;
  }): void => {
    if (!suppressMealClickRef.current) return;
    suppressMealClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  // Vertical mouse-wheel over the rail scrolls it horizontally.
  const onMealsWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const element = mealsRailRef.current;
    if (element === null) return;
    if (element.scrollWidth <= element.clientWidth) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (event.deltaY === 0) return;
    element.scrollLeft += event.deltaY;
  };

  const subtitle =
    tab === 'friends'
      ? friendCount > 0
        ? `${friendCount} 位好友`
        : '邀請朋友一起吃頓好的'
      : mealRows.length > 0
        ? `${mealRows.length} 場進行中飯局`
        : '揪朋友一起吃頓好的';

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <Page header={false} tab>
      <div className="bm-chat2-body">
        <header className="bm-chat2-head">
          <div className="bm-chat2-head-tx">
            <h1 className="big-t bm-chat2-title">{tab === 'friends' ? '好友' : '聊天'}</h1>
            <p className="bm-chat2-sub">{subtitle}</p>
          </div>
          <div className="bm-chat2-actions">
            <button
              type="button"
              className={
                tab === 'friends' ? 'bm-chat2-friends-pill is-active' : 'bm-chat2-friends-pill'
              }
              aria-pressed={tab === 'friends'}
              onClick={() => changeTab(tab === 'friends' ? 'chats' : 'friends')}
            >
              <Icon name={tab === 'friends' ? 'back' : 'users'} className="ic-s" />
              <span>{tab === 'friends' ? '返回聊天' : '好友'}</span>
              {tab === 'chats' && friendCount > 0 ? (
                <span className="bm-chat2-friends-count">{friendCount}</span>
              ) : null}
            </button>
            {tab === 'chats' ? (
              <button
                type="button"
                className={searchOpen ? 'bm-chat2-search-btn is-on' : 'bm-chat2-search-btn'}
                aria-label="搜尋聊天室"
                aria-expanded={searchOpen}
                onClick={() => {
                  if (searchOpen) {
                    changeSearch('');
                    setSearchOpen(false);
                  } else setSearchOpen(true);
                }}
              >
                <Icon name={searchOpen ? 'x' : 'search'} className="ic-s" />
              </button>
            ) : null}
          </div>
        </header>

        {tab === 'chats' && searchOpen ? (
          <div className="bm-chat2-search">
            <label className="bm-chat2-search-field" role="search">
              <Icon name="search" className="ic-s" />
              <input
                ref={searchRef}
                value={chatSearch}
                onChange={(event) => changeSearch(event.target.value)}
                placeholder="搜尋聊天室或朋友"
                aria-label="搜尋聊天室"
                maxLength={200}
              />
            </label>
            <button
              type="button"
              className="bm-chat2-search-clear"
              aria-label="清除搜尋"
              onClick={clearSearch}
            >
              <Icon name="x" className="ic-s" />
            </button>
          </div>
        ) : null}

        {tab === 'chats' ? (
          <>
            {!enabled || meals.isPending ? (
              <div className="bm-chat2-meals-rail" aria-hidden="true">
                <MealCardSkeleton />
                <MealCardSkeleton />
              </div>
            ) : meals.isError && meals.data === undefined ? null : mealRows.length > 0 ? (
              <div
                ref={mealsRailRef}
                className={`bm-chat2-meals-rail${mealsDragging ? ' is-dragging' : ''}`}
                role="group"
                aria-label="進行中的飯局"
                onPointerDown={onMealsPointerDown}
                onPointerMove={onMealsPointerMove}
                onPointerUp={onMealsPointerUp}
                onPointerCancel={onMealsPointerUp}
                onClickCapture={onMealsClickCapture}
                onWheel={onMealsWheel}
              >
                {mealRows.map((row, index) => (
                  <MealCard key={row.id} row={row} index={index} now={now} />
                ))}
              </div>
            ) : chatQuery === '' ? (
              <div className="bm-chat2-meals-rail">
                <div className="bm-chat2-meal-empty">
                  <span className="bm-chat2-meal-empty-tx">
                    <b>還沒有進行中的飯局</b>
                    <small>發起一場，把想吃的朋友揪進來</small>
                  </span>
                  <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
                    <Icon name="plus" className="ic-s" />
                    發起約飯
                  </Button>
                </div>
              </div>
            ) : null}

            <section className="bm-chat2-drawer" aria-label="聊天列表">
              <div className="bm-chat2-tabs" role="tablist" aria-label="聊天分類">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'dm'}
                  className={drawerTab === 'dm' ? 'bm-chat2-tab is-active' : 'bm-chat2-tab'}
                  onClick={() => changeDrawerTab('dm')}
                >
                  好友私訊
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'stranger'}
                  className={drawerTab === 'stranger' ? 'bm-chat2-tab is-active' : 'bm-chat2-tab'}
                  onClick={() => changeDrawerTab('stranger')}
                >
                  附近打招呼
                  {strangerCount > 0 ? (
                    <span className="bm-chat2-tab-count">{strangerCount}</span>
                  ) : null}
                </button>
              </div>
              {drawerTab === 'dm' ? (
                <>
                  {!enabled || dms.isPending ? (
                    <DmSkeleton />
                  ) : dms.isError && dms.data === undefined ? (
                    <Tip className="bm-chat-error">
                      <span>載入失敗，請再試一次</span>
                      <button type="button" className="link" onClick={() => void dms.refetch()}>
                        重試
                      </button>
                    </Tip>
                  ) : dmRows.length === 0 ? (
                    <div className="bm-chat2-dm-empty">
                      <span className="muted">
                        {chatQuery === '' ? '還沒有聊天' : '找不到符合的聊天室'}
                      </span>
                    </div>
                  ) : (
                    <div className="bm-chat2-dm-list">
                      {dmRows.map((row) => (
                        <DmRow key={row.id} row={row} now={now} />
                      ))}
                    </div>
                  )}
                  {dmRows.length > 0 && dms.hasNextPage === true ? (
                    <button
                      type="button"
                      className="link bm-chat2-load-more"
                      disabled={dms.isFetchingNextPage}
                      onClick={() => void dms.fetchNextPage()}
                    >
                      {dms.isFetchingNextPage ? '載入中…' : '載入更多'}
                    </button>
                  ) : null}
                </>
              ) : (
                <StrangerMessages enabled={chatsOpen} now={now} search={chatQuery} />
              )}
            </section>
          </>
        ) : (
          <section className="bm-friends-tab">
            <FriendsScreen embedded />
          </section>
        )}
      </div>
      {tab === 'chats' ? (
        <button type="button" className="bm-chat2-fab" onClick={() => changeTab('friends')}>
          <Icon name="edit" className="ic-s" />
          新對話
        </button>
      ) : null}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
