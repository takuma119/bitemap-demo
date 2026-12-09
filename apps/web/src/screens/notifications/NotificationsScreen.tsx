import type { NotificationItem, NotificationKind, NotificationsListOutput } from '@bitemap/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { InstallCard } from '../../pwa/InstallCard';
import { isParity } from '../onboarding/parity';
import { Icon, Page, Skeleton } from '../../ui';
import type { IconName } from '../../ui';
import { formatNotificationTime } from './formatTime';

export function iconForNotificationKind(kind: NotificationKind): IconName {
  switch (kind) {
    case 'meal.invite':
      return 'bowl';
    case 'meal.joinRequest':
      return 'users';
    case 'meal.approved':
      return 'check';
    case 'meal.decided':
      return 'sparkle';
    case 'meal.soon':
      return 'clock';
    case 'request.message':
    case 'message.dm':
    case 'message.meal':
      return 'msg';
    case 'stamp.counted':
      return 'stamp';
    case 'friend.request':
    case 'friend.accepted':
      return 'users';
    case 'precise.started':
      return 'pin';
    case 'place.firstVisitor':
      return 'star';
    case 'content.hidden':
      return 'shield';
  }
}

export interface NotificationsScreenProps {
  now?: () => number;
}

export function NotificationsScreen({ now = () => Date.now() }: NotificationsScreenProps) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/');
  const { ready, session } = useSession();
  const canQuery = ready && session !== null && session.onboardingDone;

  const list = useInfiniteQuery({
    ...trpc.notifications.list.infiniteQueryOptions(
      { limit: 30 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined },
    ),
    enabled: canQuery,
    retry: false,
  });

  const items = useMemo<NotificationItem[]>(() => {
    const pages = list.data?.pages ?? [];
    const seen = new Set<string>();
    const out: NotificationItem[] = [];
    for (const page of pages) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [list.data]);

  const unreadCount = useMemo(() => items.filter((item) => item.readAt === null).length, [items]);

  const markRead = useMutation(
    trpc.notifications.markRead.mutationOptions({
      onMutate: (input) => {
        const readAt = now();
        queryClient.setQueriesData<InfiniteData<NotificationsListOutput>>(
          { queryKey: [['notifications', 'list']] },
          (old) => {
            if (!old || !Array.isArray(old.pages)) return old;
            const idSet = 'ids' in input ? new Set(input.ids) : null;
            return {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                items: page.items.map((item) => {
                  if (item.readAt !== null) return item;
                  if (idSet === null || idSet.has(item.id)) {
                    return { ...item, readAt };
                  }
                  return item;
                }),
              })),
            };
          },
        );
      },
      onSuccess: (result) => {
        queryClient.setQueriesData<{ meals: number; requests: number; bell: number }>(
          { queryKey: [['conversations', 'badge']] },
          (old) => (old ? { ...old, bell: result.unread } : old),
        );
        void queryClient.invalidateQueries({ queryKey: [['me', 'get']] });
      },
    }),
  );

  const onTapItem = (item: NotificationItem) => {
    if (item.readAt === null) {
      markRead.mutate({ ids: [item.id] });
    }
    void navigate(item.href);
  };

  const nowMs = now();

  return (
    <Page
      title="通知"
      back
      onBack={back}
      right={
        <button
          type="button"
          className="link bm-notif-readall"
          disabled={unreadCount === 0 || markRead.isPending}
          onClick={() => markRead.mutate({ all: true })}
        >
          全部已讀
        </button>
      }
    >
      <InstallCard />
      {list.isPending && list.data === undefined && !isParity() ? (
        <Skeleton lines={4} height={52} radius={14} />
      ) : items.length === 0 && !list.isLoading ? (
        <div className="bm-notif-empty muted">還沒有通知</div>
      ) : (
        <div className="rows bm-notif-list">
          {items.map((item) => {
            const unread = item.readAt === null;
            return (
              <button
                key={item.id}
                type="button"
                className={unread ? 'row bm-notif-row is-unread' : 'row bm-notif-row'}
                onClick={() => onTapItem(item)}
              >
                <span className="r-ic">
                  <Icon name={iconForNotificationKind(item.kind)} />
                </span>
                <span className="r-tx bm-notif-tx">
                  <span className="bm-notif-head">
                    <b className="bm-notif-title">{item.title}</b>
                    <span className="bm-notif-time">
                      {formatNotificationTime(item.createdAt, nowMs)}
                    </span>
                  </span>
                  <small className="bm-notif-body">{item.body}</small>
                </span>
                {unread ? <span className="bm-notif-dot" aria-label="未讀" /> : null}
              </button>
            );
          })}
        </div>
      )}
      {list.hasNextPage ? (
        <button
          type="button"
          className="b line full bm-notif-more"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? '載入中…' : '載入更多'}
        </button>
      ) : null}
    </Page>
  );
}
