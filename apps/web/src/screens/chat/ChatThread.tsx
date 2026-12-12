/**
 * The realtime transcript and composer shared by 私訊 and 飯局聊天 (WP3.6,
 * WP4.5): paged messages with load-older, optimistic sends keyed by `clientId`
 * with rollback, read markers, and an auto-scroll that sticks to the bottom.
 * `senderOf` names and draws whoever wrote a message (the DM's peer, a meal
 * member by ref); `children` renders above the transcript and `aboveComposer`
 * between the scroller and the input bar (the meal chat's quick replies).
 */
import { CHAT_ERRORS, DM_BODY_MAX_CHARS, type ChatMessage, type FriendUser } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import {
  conversationsKey,
  withMessage,
  withStoredMessage,
  withoutClientMessage,
  type MessagesPages,
} from '../../lib/chat-cache';
import { playSfx } from '../../lib/audio';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Creature, Icon, Tip } from '../../ui';
import { chatSeparator } from './time';

/** How close to the bottom still counts as reading the newest message. */
const NEAR_BOTTOM_PX = 120;
/** How close to the top starts loading older messages. */
const LOAD_OLDER_PX = 64;

interface TrpcErrorLike {
  data?: { code?: string };
}

export interface ChatSenderLook {
  species: FriendUser['species'];
  colour: FriendUser['colour'];
  hat: FriendUser['hat'];
  acc: FriendUser['acc'];
}

export interface ChatSender {
  name: string;
  look: ChatSenderLook | null;
}

export interface ChatThreadHandle {
  /** Post `body` as a message (used by the meal chat's quick replies). */
  send: (body: string) => void;
}

export interface ChatThreadProps {
  conversationId: string;
  /** Disables the queries until the session is ready. */
  enabled?: boolean;
  /** My own wire key, stamped on optimistic rows (`u:<id>` or a meal ref). */
  mySenderKey: string | null;
  senderOf: (message: ChatMessage) => ChatSender;
  /** Defaults to the server's `mine`. Meal chats know their ref instead. */
  isMine?: (message: ChatMessage) => boolean;
  /** Marks a system line with the leaf style (meal arrivals). */
  systemLeaf?: (message: ChatMessage) => boolean;
  /** Draws the sky location button; `null` hides it (a LINE guest). */
  onLocation?: (() => void) | null;
  /**
   * `'meal'` reads the transcript as the meal room's bubbles (avatar beside
   * the sender's name, tomato-coral outgoing bubbles, no 你 label). The
   * default keeps v5's 私訊 rows untouched.
   */
  variant?: 'default' | 'meal';
  aboveComposer?: ReactNode;
  scrollerClassName?: string;
  children?: ReactNode;
  ref?: Ref<ChatThreadHandle>;
}

/** The meal room's bubble row: avatar beside the name, no 你 label on my side. */
function MealMessageRow({
  message,
  sender,
  mine,
  optimistic,
  failed,
  onRetry,
}: {
  message: ChatMessage;
  sender: ChatSender;
  mine: boolean;
  optimistic: boolean;
  failed: boolean;
  onRetry: (message: ChatMessage) => void;
}): ReactNode {
  const bubble = <span className={optimistic ? 'bb bm-msg-pending' : 'bb'}>{message.body}</span>;
  const retry =
    optimistic && failed ? (
      <button type="button" className="link bm-msg-retry" onClick={() => onRetry(message)}>
        重試
      </button>
    ) : null;
  if (mine) {
    // The meal room drops the redundant 你 label; `.n` stays in the DOM (screen
    // readers, and the e2e contract) but is visually hidden.
    return (
      <div className="msg me bm-mc-msg">
        <span className="n bm-mc-sr">你</span>
        {bubble}
        {retry}
      </div>
    );
  }
  return (
    <div className="msg bm-mc-msg">
      {sender.look === null ? null : (
        <div className="bm-mc-av">
          <Creature
            species={sender.look.species}
            colour={sender.look.colour}
            hat={sender.look.hat}
            acc={sender.look.acc}
            size={28}
          />
        </div>
      )}
      <div className="bm-mc-col">
        <span className="n">{sender.name}</span>
        {bubble}
        {retry}
      </div>
    </div>
  );
}

function MessageRow({
  message,
  sender,
  mine,
  leaf,
  failed,
  variant,
  onRetry,
}: {
  message: ChatMessage;
  sender: ChatSender;
  mine: boolean;
  leaf: boolean;
  failed: boolean;
  variant: 'default' | 'meal';
  onRetry: (message: ChatMessage) => void;
}) {
  if (message.kind === 'system') {
    return (
      <span className={leaf ? 'sys leaf' : 'sys'}>
        {leaf ? <Icon name="check" className="ic-s" /> : null}
        {message.body}
      </span>
    );
  }
  const optimistic = message.clientId !== null && message.id === message.clientId;
  if (variant === 'meal') {
    return (
      <MealMessageRow
        message={message}
        sender={sender}
        mine={mine}
        optimistic={optimistic}
        failed={failed}
        onRetry={onRetry}
      />
    );
  }
  return (
    <div className={mine ? 'msg me' : 'msg'}>
      <span className="n">
        {sender.look === null ? null : (
          <Creature
            species={sender.look.species}
            colour={sender.look.colour}
            hat={sender.look.hat}
            acc={sender.look.acc}
            size={18}
          />
        )}
        {sender.name}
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

export function ChatThread({
  conversationId,
  enabled = true,
  mySenderKey,
  senderOf,
  isMine,
  systemLeaf,
  onLocation = null,
  variant = 'default',
  aboveComposer,
  scrollerClassName,
  children,
  ref,
}: ChatThreadProps): ReactNode {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const cacheKey = trpc.conversations.messages.queryKey({ conversationId });
  const active = enabled && conversationId !== '';

  const messages = useInfiniteQuery({
    queryKey: cacheKey,
    queryFn: ({ pageParam }) =>
      trpcClient.conversations.messages.query({
        conversationId,
        ...(pageParam === null ? {} : { before: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: active,
    retry: false,
  });

  const [draft, setDraft] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const firstScrollRef = useRef(true);
  const prevHeightRef = useRef<number | null>(null);
  const markedRef = useRef<string | null>(null);
  const visible = usePageVisible();
  const mineOf = useMemo(() => isMine ?? ((message: ChatMessage) => message.mine), [isMine]);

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

  const send = useMutation(trpc.conversations.send.mutationOptions());
  const markRead = useMutation(
    trpc.conversations.markRead.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
        void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
      },
    }),
  );

  const sendWith = useCallback(
    (body: string, clientId: string) => {
      setFailed((prev) => {
        if (!prev.has(clientId)) return prev;
        const next = new Set(prev);
        next.delete(clientId);
        return next;
      });
      const optimistic: ChatMessage = {
        id: clientId,
        conversationId,
        senderKey: mySenderKey,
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
    },
    [cacheKey, conversationId, mySenderKey, queryClient, send],
  );

  const sendBody = useCallback(
    (body: string) => {
      const trimmed = body.trim();
      if (trimmed === '' || conversationId === '') return;
      playSfx('send');
      sendWith(trimmed, crypto.randomUUID());
    },
    [conversationId, sendWith],
  );

  useImperativeHandle(ref, () => ({ send: sendBody }), [sendBody]);

  const sendDraft = () => {
    const body = draft.trim();
    if (body === '') return;
    setDraft('');
    sendBody(body);
  };

  // Mark the newest message that is not mine, on open and on each arrival.
  const newestNotMine = [...items].reverse().find((item) => !mineOf(item)) ?? null;
  const newestNotMineId = newestNotMine?.id ?? null;
  useEffect(() => {
    if (!active || newestNotMineId === null || !visible) return;
    if (markedRef.current === newestNotMineId) return;
    markedRef.current = newestNotMineId;
    markRead.mutate({ conversationId, messageId: newestNotMineId });
  }, [active, conversationId, newestNotMineId, visible, markRead]);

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
    if (firstScrollRef.current || nearBottom || (last !== undefined && mineOf(last))) {
      scroller.scrollTop = scroller.scrollHeight;
      firstScrollRef.current = false;
    }
  }, [items, itemCount, mineOf]);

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
        sender={senderOf(message)}
        mine={mineOf(message)}
        leaf={systemLeaf?.(message) ?? false}
        variant={variant}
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
    <>
      <div
        className={['pg-sc', scrollerClassName].filter(Boolean).join(' ')}
        ref={scrollerRef}
        onScroll={(event) => {
          if (event.currentTarget.scrollTop <= LOAD_OLDER_PX) loadOlder();
        }}
      >
        {children}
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
      {aboveComposer}
      <div className="inputbar">
        {onLocation === null ? null : (
          <button className="ib loc" aria-label="分享位置" onClick={onLocation}>
            <Icon name="pin" />
          </button>
        )}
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
    </>
  );
}
