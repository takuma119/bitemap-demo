/** 聊天與好友 (`screens.md` §3): the chat list and the embedded friends screen. */
import { CUISINES, type ConversationSummary } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Badge, Button, Creature, Icon, Page, Row, Seg, Tag, Tip, foodIconUrl } from '../../ui';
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

export function ChatFriendsScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;
  const requestedView = new URLSearchParams(location.search).get('view');
  const tab: 'chats' | 'friends' = requestedView === 'friends' ? 'friends' : 'chats';
  const [chatFilter, setChatFilter] = useState<'all' | 'meal' | 'dm' | 'stranger'>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [chatPageIndex, setChatPageIndex] = useState(0);
  const scrollPositions = useRef<Record<'chats' | 'friends', number>>({ chats: 0, friends: 0 });

  const initialToast = (location.state as ChatFriendsState | null)?.toast ?? null;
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

  const conversationPages = (list.data?.pages ?? []).filter((page) => page.items.length > 0);
  const currentChatPage = Math.min(chatPageIndex, Math.max(0, conversationPages.length - 1));
  const shownRows = conversationPages[currentChatPage]?.items ?? [];
  const nextChatPage = currentChatPage + 1;
  const nextChatPageIsCached = conversationPages[nextChatPage] !== undefined;
  const canGoToNextChatPage = nextChatPageIsCached || list.hasNextPage === true;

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
    void navigate(`/chat-home?view=${next === 'chats' ? 'chat' : 'friends'}`, { replace: true });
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

  return (
    <Page header={false} tab>
      <div className="mh-top">
        <h1 className="big-t">聊天</h1>
      </div>
      <Seg
        options={[
          { value: 'chats', label: '聊天' },
          { value: 'friends', label: '好友' },
        ]}
        value={tab}
        onChange={changeTab}
      />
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
