/** 私訊 (`screens.md` §3): plan card, realtime chat, read pointers (WP3.6). */
import {
  CHAT_ERRORS,
  DM_BODY_MAX_CHARS,
  type ChatMessage,
  type ConversationGetOutput,
  type FriendUser,
} from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import {
  conversationsKey,
  withMessage,
  withStoredMessage,
  withoutClientMessage,
  type MessagesPages,
} from '../../lib/chat-cache';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Button, Card, Creature, Icon, Page, Tag, Tile, Tip } from '../../ui';
import { chatClock, chatSeparator, planDay } from './time';

const SAFETY_TIP = '有人要你加 LINE、轉帳或投資，先小心。可撥 165 反詐騙專線';
/** How close to the bottom still counts as reading the newest message. */
const NEAR_BOTTOM_PX = 120;
/** How close to the top starts loading older messages. */
const LOAD_OLDER_PX = 64;

interface TrpcErrorLike {
  data?: { code?: string };
}

interface ChatNavState {
  toast?: string;
}

interface CreatureLook {
  species: FriendUser['species'];
  colour: FriendUser['colour'];
  hat: FriendUser['hat'];
  acc: FriendUser['acc'];
}

function creatureOf(user: FriendUser | null): CreatureLook | null {
  if (user === null) return null;
  return { species: user.species, colour: user.colour, hat: user.hat, acc: user.acc };
}

function MessageRow({
  message,
  peer,
  peerName,
  me,
  failed,
  onRetry,
}: {
  message: ChatMessage;
  peer: CreatureLook | null;
  peerName: string;
  me: CreatureLook | null;
  failed: boolean;
  onRetry: (message: ChatMessage) => void;
}) {
  if (message.kind === 'system') {
    return <span className="sys">{message.body}</span>;
  }
  const look = message.mine ? me : peer;
  const name = message.senderName ?? (message.mine ? '你' : peerName);
  const optimistic = message.clientId !== null && message.id === message.clientId;
  return (
    <div className={message.mine ? 'msg me' : 'msg'}>
      <span className="n">
        {look === null ? null : (
          <Creature
            species={look.species}
            colour={look.colour}
            hat={look.hat}
            acc={look.acc}
            size={18}
          />
        )}
        {name}
      </span>
      <span className={optimistic ? 'bb bm-msg-pending' : 'bb'}>{message.body}</span>
      {optimistic && failed ? (
        <button type="button" className="link bm-msg-retry" onClick={() => onRetry(message)}>
          重試
        </button>
      ) : null}
    </div>
  );
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

export function DmScreen() {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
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

  const cacheKey = trpc.conversations.messages.queryKey({
    conversationId: conversationId ?? '',
  });
  const messages = useInfiniteQuery({
    queryKey: cacheKey,
    queryFn: ({ pageParam }) =>
      trpcClient.conversations.messages.query({
        conversationId: conversationId ?? '',
        ...(pageParam === null ? {} : { before: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    retry: false,
  });

  const [draft, setDraft] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const firstScrollRef = useRef(true);
  const prevHeightRef = useRef<number | null>(null);
  const markedRef = useRef<string | null>(null);
  const notFoundRef = useRef(false);
  const visible = usePageVisible();

  // Pages come newest-first (the query reads backwards), so reverse them for
  // the transcript's oldest-to-newest order.
  const items = useMemo(
    () =>
      messages.data?.pages
        .slice()
        .reverse()
        .flatMap((page) => page.items) ?? [],
    [messages.data],
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const data: ConversationGetOutput | undefined = conversation.data;

  // A new conversation id (same route, new query) starts a fresh transcript.
  useEffect(() => {
    firstScrollRef.current = true;
    prevHeightRef.current = null;
    markedRef.current = null;
  }, [conversationId]);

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

  const send = useMutation(trpc.conversations.send.mutationOptions());
  const markRead = useMutation(trpc.conversations.markRead.mutationOptions());

  const sendWith = (body: string, clientId: string) => {
    if (conversationId === null) return;
    setFailed((prev) => {
      if (!prev.has(clientId)) return prev;
      const next = new Set(prev);
      next.delete(clientId);
      return next;
    });
    const optimistic: ChatMessage = {
      id: clientId,
      conversationId,
      senderKey: session.data == null ? null : `u:${session.data.userId}`,
      mine: true,
      senderName: '你',
      kind: 'text',
      body,
      createdAt: Date.now(),
      clientId,
    };
    const current = queryClient.getQueryData<MessagesPages>(cacheKey);
    if (current !== undefined) {
      queryClient.setQueryData<MessagesPages>(cacheKey, withMessage(current, optimistic));
    }
    send.mutate(
      { conversationId, body, clientId },
      {
        onSuccess: (stored) => {
          const dataNow = queryClient.getQueryData<MessagesPages>(cacheKey);
          if (dataNow !== undefined) {
            queryClient.setQueryData<MessagesPages>(
              cacheKey,
              withStoredMessage(dataNow, clientId, stored),
            );
          }
          void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
        },
        onError: (error) => {
          if ((error as TrpcErrorLike | null)?.data?.code === 'FORBIDDEN') {
            const dataNow = queryClient.getQueryData<MessagesPages>(cacheKey);
            if (dataNow !== undefined) {
              queryClient.setQueryData<MessagesPages>(
                cacheKey,
                withoutClientMessage(dataNow, clientId),
              );
            }
            setToast(CHAT_ERRORS.BLOCKED);
            void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
            void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
            return;
          }
          setFailed((prev) => {
            const next = new Set(prev);
            next.add(clientId);
            return next;
          });
        },
      },
    );
  };

  const sendDraft = () => {
    const body = draft.trim();
    if (body === '' || conversationId === null) return;
    setDraft('');
    sendWith(body, crypto.randomUUID());
  };

  // Mark the newest message that is not mine, on open and on each arrival.
  const newestNotMine = [...items].reverse().find((item) => !item.mine) ?? null;
  const newestNotMineId = newestNotMine?.id ?? null;
  useEffect(() => {
    if (conversationId === null || newestNotMineId === null || !visible) return;
    if (markedRef.current === newestNotMineId) return;
    markedRef.current = newestNotMineId;
    markRead.mutate({ conversationId, messageId: newestNotMineId });
  }, [conversationId, newestNotMineId, visible, markRead]);

  // Older pages load when the scroller reaches the top; keep the viewport
  // anchored on the message the reader was looking at.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = messages;
  const loadOlder = () => {
    const scroller = scrollerRef.current;
    if (scroller === null || !hasNextPage || isFetchingNextPage) return;
    prevHeightRef.current = scroller.scrollHeight;
    void fetchNextPage();
  };

  const itemCount = items.length;
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    if (prevHeightRef.current !== null) {
      scroller.scrollTop = scroller.scrollHeight - prevHeightRef.current;
      prevHeightRef.current = null;
      return;
    }
    const nearBottom =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM_PX;
    const last = items[items.length - 1];
    if (firstScrollRef.current || nearBottom || last?.mine === true) {
      scroller.scrollTop = scroller.scrollHeight;
      firstScrollRef.current = false;
    }
  }, [items, itemCount]);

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

  const back = () => {
    void navigate(-1);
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
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  const peer = creatureOf(data.peer);
  const myLook: CreatureLook | null =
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

  const timeline: ReactNode[] = [];
  let previousAt: number | null = null;
  for (const message of items) {
    const separator = chatSeparator(previousAt, message.createdAt, now);
    if (separator !== null) {
      timeline.push(
        <span className="sys" key={`sep-${message.id}`}>
          {separator}
        </span>,
      );
    }
    timeline.push(
      <MessageRow
        key={message.id}
        message={message}
        peer={peer}
        peerName={data.title}
        me={myLook}
        failed={message.clientId !== null && failed.has(message.clientId)}
        onRetry={(failedMessage) => {
          if (failedMessage.clientId === null) return;
          sendWith(failedMessage.body, failedMessage.clientId);
        }}
      />,
    );
    previousAt = message.createdAt;
  }

  return (
    <div className="pg">
      <header className="hd dm-hd">
        <button className="rb" data-back aria-label="返回" onClick={back}>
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
      <div
        className="pg-sc"
        ref={scrollerRef}
        onScroll={(event) => {
          if (event.currentTarget.scrollTop <= LOAD_OLDER_PX) loadOlder();
        }}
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
        {messages.isPending ? (
          <span className="muted">載入中…</span>
        ) : messages.isError ? (
          <Tip className="bm-chat-error">
            <span>訊息載入失敗</span>
          </Tip>
        ) : (
          <div className="chat">{timeline}</div>
        )}
      </div>
      <div className="inputbar">
        <button className="ib loc" aria-label="分享位置" onClick={() => void navigate('/precise')}>
          <Icon name="pin" />
        </button>
        <label className="fld">
          <input
            value={draft}
            maxLength={DM_BODY_MAX_CHARS}
            placeholder="說點什麼…"
            aria-label="訊息"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                sendDraft();
              }
            }}
          />
        </label>
        <button className="ib coral" aria-label="送出" onClick={sendDraft}>
          <Icon name="send" />
        </button>
      </div>
      <div className="bm-chat-foot" />
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
