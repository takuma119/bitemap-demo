/** 約飯 (`screens.md` §3): invites, 可加入 and the 飯局與私訊 list. */
import { CUISINES, type ConversationSummary, type MealInviteItem } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { Badge, Button, Creature, Icon, Page, Row, Tag, Tip, foodIconUrl } from '../../ui';
import type { TagVariant } from '../../ui';
import { chatClock, listTime } from './time';

function foodZh(key: string): string {
  if (key === 'any') return '都可以';
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? key;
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
  choosing: { zh: '滑選中', variant: 'coral' },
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

function ConversationRow({ row, now }: { row: ConversationSummary; now: number }) {
  const navigate = useNavigate();
  const time = row.lastMessageAt === null ? null : listTime(row.lastMessageAt, now);
  const open = () => {
    if (row.kind === 'dm') {
      void navigate(`/dm?id=${encodeURIComponent(row.id)}`);
      return;
    }
    const target = isDeciding(row) ? '/meal' : '/meal-chat';
    void navigate(`${target}?id=${encodeURIComponent(row.mealId ?? row.id)}`);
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
  if (lat === null || lng === null || tables.length + intents.length === 0) return null;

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
  const location = useLocation();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;

  const invites = useQuery({
    ...trpc.meals.invitesForMe.queryOptions({}),
    enabled,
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

  const list = useInfiniteQuery(
    trpc.conversations.list.infiniteQueryOptions(
      {},
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled,
        retry: false,
      },
    ),
  );

  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null || !hasNextPage || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { root: sentinel.closest('.pg-sc'), rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <Page header={false} tab>
      <div className="mh-top">
        <h1 className="big-t">約飯</h1>
        <div className="bm-mh-actions">
          <Button
            variant="line"
            sm
            style={{ boxShadow: 'var(--c-shadow)' }}
            onClick={() => void navigate('/friends')}
          >
            <Icon name="users" className="ic-s" />
            好友
          </Button>
          <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
            <Icon name="plus" className="ic-s" />
            約飯
          </Button>
        </div>
      </div>
      {(invites.data?.items ?? []).length === 0
        ? null
        : (invites.data?.items ?? []).map((invite) => (
            <InviteCard
              key={invite.inviteId}
              invite={invite}
              pending={respond.isPending && respond.variables?.inviteId === invite.inviteId}
              onRespond={(action) => respond.mutate({ inviteId: invite.inviteId, action })}
            />
          ))}
      <JoinableRows lat={engine?.fix?.lat ?? null} lng={engine?.fix?.lng ?? null} />
      <div className="sec-t">飯局與私訊</div>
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
      ) : list.isError ? (
        <Tip className="bm-chat-error">
          <span>載入失敗，請再試一次</span>
          <button type="button" className="link" onClick={() => void list.refetch()}>
            重試
          </button>
        </Tip>
      ) : rows.length === 0 ? (
        <div className="card bm-chat-empty">
          <span className="muted">還沒有飯局或私訊</span>
        </div>
      ) : (
        <div className="rows">
          {rows.map((row) => (
            <ConversationRow key={row.id} row={row} now={now} />
          ))}
          <div ref={sentinelRef} aria-hidden="true" />
        </div>
      )}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
