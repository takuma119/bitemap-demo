/** 好友與邀請 (`screens.md` §3): search, requests, suggestions, friend rows (WP3.5). */
import {
  FRIEND_ERRORS,
  TITLES,
  type FriendRelation,
  type FriendSearchOutput,
  type FriendUser,
} from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Badge, Button, Creature, Icon, Page, RoundButton, Seg } from '../../ui';
import { foodZh, relativeTime } from '../people/labels';

type FriendsTab = 'friends' | 'inv' | 'req';

const TITLE_ZH = new Map<string, string>(TITLES.map((title) => [title.key, title.zh]));

function titleZh(key: string): string {
  return TITLE_ZH.get(key) ?? '';
}

interface TrpcErrorLike {
  data?: { code?: string };
  message?: string;
}

function searchErrorMessage(error: unknown): string {
  const like = error as TrpcErrorLike | null;
  if (like?.data?.code === 'TOO_MANY_REQUESTS') return FRIEND_ERRORS.SEARCH_RATE_LIMITED;
  return '搜尋失敗，請再試一次';
}

/** The v5 friend row: creature 44, name, 「{title} · 一起吃過 {n} 次」, msg icon. */
function FriendRow({
  row,
  onOpenCard,
  onOpenDm,
}: {
  row: FriendUser & { ateTogether: number };
  onOpenCard: () => void;
  onOpenDm: () => void;
}) {
  return (
    <div className="row" data-go="dm">
      <button
        type="button"
        className="tile bm-friend-avatar-button"
        aria-label={`查看 ${row.displayName} 的美食名片`}
        onClick={onOpenCard}
      >
        <Creature species={row.species} colour={row.colour} hat={row.hat} acc={row.acc} size={44} />
      </button>
      <button type="button" className="tx bm-friend-name-button" onClick={onOpenCard}>
        <b>{row.displayName}</b>
        <small>
          {titleZh(row.titleKey)} · 一起吃過 {row.ateTogether} 次
        </small>
      </button>
      <button
        type="button"
        className="bm-friend-dm-button"
        aria-label={`傳訊息給 ${row.displayName}`}
        onClick={onOpenDm}
      >
        <Icon name="msg" />
      </button>
    </div>
  );
}

/** Skeleton rows while the friend list or the session is still loading. */
function FriendSkeleton() {
  return (
    <div className="rows bm-friend-skeleton" aria-hidden="true">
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
  );
}

export function FriendsScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/me');
  const location = useLocation();

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;

  const list = useQuery({ ...trpc.friends.list.queryOptions(), enabled, retry: false });
  const overview = useQuery({ ...trpc.friends.overview.queryOptions(), enabled, retry: false });
  const incoming = useQuery({ ...trpc.friends.incoming.queryOptions(), enabled, retry: false });
  const suggestions = useQuery({
    ...trpc.friends.suggestions.queryOptions(),
    enabled,
    retry: false,
  });
  const inbox = useQuery({ ...trpc.requests.inbox.queryOptions(), enabled, retry: false });

  const [tab, setTab] = useState<FriendsTab>(() => {
    const raw = new URLSearchParams(location.search).get('tab');
    return raw === 'inv' || (!embedded && raw === 'req') ? raw : 'friends';
  });
  const [text, setText] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<FriendSearchOutput | null>(null);
  const [relation, setRelation] = useState<FriendRelation | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(
    (location.state as { toast?: string } | null)?.toast ?? null,
  );
  const [sentTo, setSentTo] = useState<ReadonlySet<string>>(new Set());
  const searchSeq = useRef(0);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const invalidate = () => {
    for (const procedure of ['list', 'overview', 'incoming', 'suggestions'] as const) {
      void queryClient.invalidateQueries({ queryKey: [['friends', procedure]] });
    }
  };

  const invalidateRequests = () => {
    void queryClient.invalidateQueries({ queryKey: [['requests', 'inbox']] });
    void queryClient.invalidateQueries({ queryKey: [['friends', 'overview']] });
    void queryClient.invalidateQueries({ queryKey: [['conversations', 'badge']] });
  };

  const acceptRequest = useMutation(
    trpc.requests.accept.mutationOptions({
      onSuccess: ({ conversationId }) => {
        invalidateRequests();
        void navigate(`/dm?id=${encodeURIComponent(conversationId)}`);
      },
      onError: (error) => setToast(error.message),
    }),
  );

  const removeRequest = useMutation(
    trpc.requests.remove.mutationOptions({
      onSuccess: (_data, input) => {
        queryClient.setQueryData(trpc.requests.inbox.queryKey(), (current) =>
          current === undefined
            ? current
            : { items: current.items.filter((item) => item.id !== input.id) },
        );
        invalidateRequests();
      },
      onError: (error) => setToast(error.message),
    }),
  );

  const openDm = useMutation(
    trpc.conversations.openDm.mutationOptions({
      onSuccess: ({ conversationId }) => {
        void navigate(`/dm?id=${encodeURIComponent(conversationId)}`);
      },
      onError: () => setToast('開啟私訊失敗，請再試一次'),
    }),
  );

  const request = useMutation(
    trpc.friends.request.mutationOptions({
      onSuccess: (data) => {
        invalidate();
        if (result?.user !== null && result?.user !== undefined) {
          const userId = result.user.userId;
          setRelation(data.status === 'friends' ? 'friend' : 'requested');
          setSentTo((current) => new Set(current).add(userId));
        }
      },
      onError: () => setToast('加好友失敗，請再試一次'),
    }),
  );

  const respond = useMutation(
    trpc.friends.respond.mutationOptions({
      onSuccess: (data) => {
        invalidate();
        if (data.status === 'friends' && result?.user !== null && result?.user !== undefined) {
          setRelation('friend');
        }
      },
      onError: () => setToast('回覆失敗，請再試一次'),
    }),
  );

  const suggest = useMutation(
    trpc.friends.request.mutationOptions({
      onSuccess: (_data, input) => {
        invalidate();
        setSentTo((current) => new Set(current).add(input.userId));
      },
      onError: () => setToast('加好友失敗，請再試一次'),
    }),
  );

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const q = text.trim();
    if (q === '' || !enabled || searching) return;
    const seq = searchSeq.current + 1;
    searchSeq.current = seq;
    setSearching(true);
    setSearchError(null);
    setResult(null);
    setRelation(null);
    trpcClient.friends.search
      .query({ q })
      .then((data) => {
        if (searchSeq.current !== seq) return;
        setResult(data);
      })
      .catch((error: unknown) => {
        if (searchSeq.current !== seq) return;
        setSearchError(searchErrorMessage(error));
      })
      .finally(() => {
        if (searchSeq.current === seq) setSearching(false);
      });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    // IME candidate selection also fires Enter; wait for composition to end.
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  const hit = result?.user ?? null;
  const shownRelation = relation ?? hit?.relation ?? null;
  const incomingItems = incoming.data?.items ?? [];
  const suggestionItems = suggestions.data?.items ?? [];
  const requestItems = inbox.data?.items ?? [];
  const friendRows = list.data?.items ?? [];
  const friendCount = overview.data?.friendCount ?? friendRows.length;
  const inviteCount = overview.data?.inviteCount ?? 0;
  const requestCount = overview.data?.requestCount ?? 0;

  const tabs: Array<{ value: FriendsTab; label: ReactNode }> = [
    { value: 'friends' as const, label: <>好友</> },
    {
      value: 'inv' as const,
      label: (
        <>
          邀請
          {inviteCount > 0 ? <Badge>{inviteCount}</Badge> : null}
        </>
      ),
    },
    ...(!embedded
      ? [
          {
            value: 'req' as const,
            label: (
              <>
                陌生訊息
                {requestCount > 0 ? <Badge>{requestCount}</Badge> : null}
              </>
            ),
          },
        ]
      : []),
  ];

  const renderSearchResult = () => {
    if (searchError !== null) {
      return (
        <div className="tip" role="status">
          <Icon name="clock" className="ic-s" />
          <span>{searchError}</span>
        </div>
      );
    }
    if (searching) return null;
    if (result === null) return null;
    if (hit === null) {
      return (
        <p className="muted bm-friend-notfound" role="status">
          找不到這個 ID 或手機號碼
        </p>
      );
    }
    const action =
      shownRelation === 'friend' ? (
        <Button
          variant="line"
          sm
          disabled={openDm.isPending}
          onClick={() => openDm.mutate({ userId: hit.userId })}
        >
          傳訊息
        </Button>
      ) : shownRelation === 'incoming' ? (
        <Button
          variant="coral"
          sm
          disabled={respond.isPending}
          onClick={() => {
            const item = incomingItems.find((entry) => entry.from.userId === hit.userId);
            if (item !== undefined) respond.mutate({ requestId: item.requestId, accept: true });
          }}
        >
          接受
        </Button>
      ) : shownRelation === 'requested' ? (
        <Button variant="coral" sm disabled>
          已送出
        </Button>
      ) : (
        <Button
          variant="coral"
          sm
          disabled={request.isPending}
          onClick={() => request.mutate({ userId: hit.userId })}
        >
          加好友
        </Button>
      );
    return (
      <div className="card bm-friend-result" style={{ flexDirection: 'row', alignItems: 'center' }}>
        <span className="tile">
          <Creature
            species={hit.species}
            colour={hit.colour}
            hat={hit.hat}
            acc={hit.acc}
            size={44}
          />
        </span>
        <span className="tx">
          <b>{hit.displayName}</b>
          <small className="muted">@{hit.handle}</small>
        </span>
        {action}
      </div>
    );
  };

  const content = (
    <>
      <Seg options={tabs} value={tab} onChange={setTab} />

      {tab === 'friends' ? (
        <>
          <form
            className="search"
            style={{ flex: 'none', height: 46 }}
            role="search"
            onSubmit={submit}
          >
            <Icon name="search" className="ic-s" />
            <input
              className="bm-search-input bm-friends-search"
              type="text"
              value={text}
              maxLength={40}
              placeholder="用 ID 或手機號碼找朋友"
              aria-label="用 ID 或手機號碼找朋友"
              enterKeyHint="search"
              autoComplete="off"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
            />
            <button
              type="button"
              className="bm-friends-qr-button"
              aria-label="我的 QR"
              onClick={() => void navigate('/my-qr')}
            >
              <Icon name="qr" className="ic-s" />
            </button>
          </form>
          {renderSearchResult()}

          {suggestionItems.map((item) => {
            const sent = sentTo.has(item.user.userId);
            return (
              <div
                className="card"
                key={`${item.user.userId}-${item.mealId}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <span className="tile l">
                  <Creature
                    species={item.user.species}
                    colour={item.user.colour}
                    hat={item.user.hat}
                    acc={item.user.acc}
                    size={60}
                  />
                </span>
                <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b>
                    你和 {item.user.displayName} 一起吃了 {item.placeName}
                  </b>
                  <small className="muted">加好友？</small>
                </span>
                <Button
                  variant="coral"
                  sm
                  disabled={sent || suggest.isPending}
                  onClick={() => suggest.mutate({ userId: item.user.userId })}
                >
                  {sent ? '已送出' : '加好友'}
                </Button>
              </div>
            );
          })}

          <div className="sec-t">
            好友<span>{friendCount} 位</span>
          </div>
          {!enabled || list.isPending ? (
            <FriendSkeleton />
          ) : list.isError ? (
            <div className="tip" role="alert">
              好友載入失敗{' '}
              <button type="button" className="link" onClick={() => void list.refetch()}>
                重試
              </button>
            </div>
          ) : friendRows.length === 0 ? (
            <p className="muted bm-empty">還沒有好友，用 ID 或 QR 加朋友</p>
          ) : (
            <div className="rows">
              {friendRows.map((row) => (
                <FriendRow
                  key={row.userId}
                  row={row}
                  onOpenCard={() =>
                    void navigate(`/bitecard?userId=${encodeURIComponent(row.userId)}`)
                  }
                  onOpenDm={() => openDm.mutate({ userId: row.userId })}
                />
              ))}
            </div>
          )}
        </>
      ) : null}

      {tab === 'inv' ? (
        !enabled || incoming.isPending ? (
          <FriendSkeleton />
        ) : incoming.isError ? (
          <div className="tip" role="alert">
            好友邀請載入失敗{' '}
            <button type="button" className="link" onClick={() => void incoming.refetch()}>
              重試
            </button>
          </div>
        ) : incomingItems.length === 0 ? (
          <div className="tip" role="status">
            <Icon name="gift" className="ic-s" />
            <span>目前沒有好友邀請</span>
          </div>
        ) : (
          <div className="bm-friend-incoming">
            {incomingItems.map((item) => (
              <div className="card bm-friend-result" key={item.requestId}>
                <div className="bm-friend-line">
                  <span className="tile">
                    <Creature
                      species={item.from.species}
                      colour={item.from.colour}
                      hat={item.from.hat}
                      acc={item.from.acc}
                      size={44}
                    />
                  </span>
                  <span className="tx">
                    <b>{item.from.displayName} 想加你好友</b>
                    <small className="muted">@{item.from.handle}</small>
                  </span>
                </div>
                <div className="bm-friend-actions">
                  <Button
                    variant="coral"
                    sm
                    disabled={respond.isPending}
                    onClick={() => respond.mutate({ requestId: item.requestId, accept: true })}
                  >
                    接受
                  </Button>
                  <Button
                    variant="line"
                    sm
                    disabled={respond.isPending}
                    onClick={() => respond.mutate({ requestId: item.requestId, accept: false })}
                  >
                    略過
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      {tab === 'req' ? (
        <>
          {!enabled || inbox.isPending ? (
            <FriendSkeleton />
          ) : requestItems.length === 0 ? (
            <div className="tip" role="status">
              <Icon name="msg" className="ic-s" />
              <span>目前沒有陌生訊息</span>
            </div>
          ) : (
            requestItems.map((item) => (
              <div className="card" key={item.id}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span className="tile">
                    <Creature
                      species={item.species}
                      colour={item.colour}
                      hat={item.hat}
                      size={44}
                    />
                  </span>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <b>{item.alias}</b>
                    <small className="muted">
                      {item.foodKey === null ? '附近' : `附近 · 想吃${foodZh(item.foodKey)}`}
                    </small>
                  </span>
                  <span className="tag">{relativeTime(item.createdAt)}</span>
                </div>
                <div className="inset" style={{ fontSize: 15 }}>
                  {item.body}
                </div>
                <div className="b2">
                  <Button
                    variant="coral"
                    sm
                    disabled={acceptRequest.isPending}
                    onClick={() => acceptRequest.mutate({ id: item.id })}
                  >
                    接受
                  </Button>
                  <Button
                    variant="line"
                    sm
                    disabled={removeRequest.isPending}
                    onClick={() => removeRequest.mutate({ id: item.id })}
                  >
                    刪除
                  </Button>
                </div>
              </div>
            ))
          )}
          <p className="cap">接受前，對方看不到你的名字，也不知道你讀了</p>
        </>
      ) : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );

  return embedded ? (
    <div className="bm-friends-embedded">{content}</div>
  ) : (
    <Page
      title="好友"
      tab
      onBack={back}
      right={<RoundButton icon="qr" label="我的 QR" onClick={() => void navigate('/my-qr')} />}
    >
      {content}
    </Page>
  );
}
