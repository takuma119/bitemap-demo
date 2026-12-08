import type { NotificationItem, NotificationsListOutput } from '@bitemap/shared';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { eventHandlers } from '../../lib/events';
import { formatNotificationTime } from './formatTime';
import { NotificationsScreen } from './NotificationsScreen';

const mockNavigate = vi.fn();
const mockMarkReadMutate = vi.fn();
let mockListPages: NotificationsListOutput[] = [];

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../app/useSession', () => ({
  useSession: () => ({
    ready: true,
    session: { userId: 'u-1', onboardingDone: true },
  }),
}));

vi.mock('../../lib/trpc', () => ({
  useTRPC: () => ({
    notifications: {
      list: {
        infiniteQueryOptions: () => ({
          queryKey: [['notifications', 'list'], { input: { limit: 30 }, type: 'infinite' }],
          queryFn: () => Promise.resolve(mockListPages[0] ?? { items: [], nextCursor: null }),
          initialPageParam: undefined,
          getNextPageParam: () => undefined,
        }),
      },
      markRead: {
        mutationOptions: (opts?: Record<string, unknown>) => ({
          mutationFn: (input: unknown) => {
            mockMarkReadMutate(input);
            return Promise.resolve({ unread: 0 });
          },
          ...opts,
        }),
      },
    },
  }),
}));

/** Reference oracle for Taipei relative time from the brief rules. */
function oracleRelativeTime(createdAt: number, now: number): string {
  const diff = Math.max(0, now - createdAt);
  if (diff < 60_000) return '剛剛';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分鐘前`;
  const tzOffset = 8 * 3_600_000;
  const dayNow = Math.floor((now + tzOffset) / 86_400_000);
  const dayCreated = Math.floor((createdAt + tzOffset) / 86_400_000);
  if (dayNow === dayCreated) return `${Math.floor(diff / 3_600_000)} 小時前`;
  if (dayNow - dayCreated === 1) return '昨天';
  const d = new Date(createdAt + tzOffset);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

describe('formatNotificationTime', () => {
  it('matches oracle at all boundaries (59 s / 60 s / 59 min / 60 min / yesterday 23:59 Taipei)', () => {
    // 2026-12-08 10:00:00 Asia/Taipei = 2026-12-08T02:00:00Z
    const now = Date.UTC(2026, 11, 8, 2, 0, 0);
    const cases = [
      now - 59_000, // 59 s -> 剛剛
      now - 60_000, // 60 s -> 1 分鐘前
      now - 59 * 60_000, // 59 min -> 59 分鐘前
      now - 60 * 60_000, // 60 min -> 1 小時前
      Date.UTC(2026, 11, 7, 15, 59, 0), // yesterday 23:59 Taipei -> 昨天
      Date.UTC(2026, 11, 5, 4, 0, 0), // 3 days ago -> 12月5日
    ];
    for (const ts of cases) {
      expect(formatNotificationTime(ts, now)).toBe(oracleRelativeTime(ts, now));
    }
    expect(formatNotificationTime(now - 59_000, now)).toBe('剛剛');
    expect(formatNotificationTime(now - 60_000, now)).toBe('1 分鐘前');
    expect(formatNotificationTime(now - 59 * 60_000, now)).toBe('59 分鐘前');
    expect(formatNotificationTime(now - 60 * 60_000, now)).toBe('1 小時前');
    expect(formatNotificationTime(Date.UTC(2026, 11, 7, 15, 59, 0), now)).toBe('昨天');
    expect(formatNotificationTime(Date.UTC(2026, 11, 5, 4, 0, 0), now)).toBe('12月5日');
  });
});

describe('NotificationsScreen', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockMarkReadMutate.mockReset();
    mockListPages = [];
  });

  function renderScreen(items: NotificationItem[], now: number) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const page: NotificationsListOutput = { items, nextCursor: null };
    mockListPages = [page];
    queryClient.setQueryData<InfiniteData<NotificationsListOutput>>(
      [['notifications', 'list'], { input: { limit: 30 }, type: 'infinite' }],
      { pages: [page], pageParams: [undefined] },
    );
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/notifications']}>
          <NotificationsScreen now={() => now} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('renders rows with relative times, marks read + navigates on tap, and supports 全部已讀', async () => {
    const now = Date.UTC(2026, 11, 8, 2, 0, 0);
    const items: NotificationItem[] = [
      {
        id: '01950000-0000-7000-8000-000000000001',
        kind: 'meal.invite',
        refType: 'meal',
        refId: 'm1',
        title: '新飯局邀請',
        body: '阿哲邀你去吃拉麵',
        createdAt: now - 30_000,
        readAt: null,
        href: '/meal?id=m1',
      },
      {
        id: '01950000-0000-7000-8000-000000000002',
        kind: 'friend.accepted',
        refType: 'user',
        refId: 'u2',
        title: '好友通過',
        body: '小美接受了你的好友邀請',
        createdAt: Date.UTC(2026, 11, 7, 15, 59, 0),
        readAt: null,
        href: '/friends',
      },
    ];

    renderScreen(items, now);

    expect(screen.getByText('新飯局邀請')).toBeInTheDocument();
    expect(screen.getByText('剛剛')).toBeInTheDocument();
    expect(screen.getByText('昨天')).toBeInTheDocument();

    fireEvent.click(screen.getByText('新飯局邀請'));
    await waitFor(() =>
      expect(mockMarkReadMutate).toHaveBeenCalledWith({
        ids: ['01950000-0000-7000-8000-000000000001'],
      }),
    );
    expect(mockNavigate).toHaveBeenCalledWith('/meal?id=m1');

    fireEvent.click(screen.getByRole('button', { name: '全部已讀' }));
    await waitFor(() => expect(mockMarkReadMutate).toHaveBeenCalledWith({ all: true }));
  });
});

describe('eventHandlers.notification', () => {
  const sampleEvent = {
    type: 'notification' as const,
    notification: {
      id: '01950000-0000-7000-8000-000000000099',
      kind: 'meal.invite',
      refType: 'meal',
      refId: 'm9',
      title: '飯局通知',
      body: '有人加入你的飯局',
      createdAt: 1_700_000_000_000,
      readAt: null,
    },
  };

  it('prepends once to an infinite-query cache and deduplicates repeated ids', () => {
    const queryClient = new QueryClient();
    const key = [['notifications', 'list'], { input: { limit: 30 }, type: 'infinite' }];
    queryClient.setQueryData<InfiniteData<NotificationsListOutput>>(key, {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });

    eventHandlers.notification(queryClient, sampleEvent);
    eventHandlers.notification(queryClient, sampleEvent);

    const data = queryClient.getQueryData<InfiniteData<NotificationsListOutput>>(key);
    expect(data?.pages[0]?.items).toHaveLength(1);
    expect(data?.pages[0]?.items[0]?.id).toBe(sampleEvent.notification.id);
  });

  it('prepends once to a single-page cache and deduplicates repeated ids', () => {
    const queryClient = new QueryClient();
    const key = [['notifications', 'list'], { input: { limit: 30 } }];
    queryClient.setQueryData<NotificationsListOutput>(key, { items: [], nextCursor: null });

    eventHandlers.notification(queryClient, sampleEvent);
    eventHandlers.notification(queryClient, sampleEvent);

    const data = queryClient.getQueryData<NotificationsListOutput>(key);
    expect(data?.items).toHaveLength(1);
    expect(data?.items[0]?.id).toBe(sampleEvent.notification.id);
  });

  it('does not throw when no cache exists', () => {
    const queryClient = new QueryClient();
    expect(() => eventHandlers.notification(queryClient, sampleEvent)).not.toThrow();
  });
});
