/**
 * `MealScreen` in the G1 editorial shell (暖紙報刊感): the running header, the
 * vote board, the decided restaurant, the chat bar and the host's 確認餐廳
 * footer. `./MealG1Board` is stubbed so this file owns the SCREEN's wiring —
 * which props the shell hands down, and where its callbacks take the user — while
 * the board's own layout lives in the component tests next to it. The stubs
 * mirror the contract (class names and copy) and echo back the props they get.
 */
import type { MealMemberView, MealView } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { TRPCProvider } from '../../lib/trpc';
import { MealScreen } from './MealScreen';

interface HeaderStubProps {
  meal: MealView;
  isHost: boolean;
  statusLabel: string;
  statusKind: 'choosing' | 'decided' | 'done' | 'ended';
  onRenameClick: () => void;
  onInviteClick: () => void;
  onShareClick: () => void;
}

interface BoardStubProps {
  meal: MealView;
  unvotedOnly: boolean;
  onToggleUnvoted: () => void;
  votePending: boolean;
  onVote: (placeId: string, liked: boolean) => void;
  onSwipeBrowse: () => void;
  onAddPlace: () => void;
  onLeaderNameChange: (name: string | null) => void;
}

interface ChatBarStubProps {
  meal: MealView;
  lastMessage: { body: string } | undefined;
  unread: number;
  onOpenChat: () => void;
}

vi.mock('./MealG1Board', () => ({
  MealG1Header: ({
    meal,
    isHost,
    statusLabel,
    statusKind,
    onRenameClick,
    onInviteClick,
    onShareClick,
  }: HeaderStubProps) => (
    <header className="bm-ml-header" data-status-kind={statusKind} data-is-host={String(isHost)}>
      <h1 className="bm-ml-title">{meal.title}</h1>
      <span className="bm-ml-status">{statusLabel}</span>
      <span className="bm-ml-members">{`${meal.members.length} 人`}</span>
      <button type="button" onClick={onRenameClick}>
        + 重新命名
      </button>
      <button type="button" onClick={onInviteClick}>
        + 邀請
      </button>
      <button type="button" onClick={onShareClick}>
        LINE 連結
      </button>
    </header>
  ),
  MealG1VoteBoard: ({
    meal,
    unvotedOnly,
    onToggleUnvoted,
    votePending,
    onVote,
    onSwipeBrowse,
    onAddPlace,
    onLeaderNameChange,
  }: BoardStubProps) => (
    <section
      className="bm-ml-board bm-ml-vote-board"
      data-unvoted-only={String(unvotedOnly)}
      data-vote-pending={String(votePending)}
    >
      <h2>候選餐廳</h2>
      <button type="button" onClick={onToggleUnvoted}>
        篩選未投票
      </button>
      {meal.options.map((option) => (
        <div
          key={option.placeId}
          className="bm-ml-row"
          data-place-id={option.placeId}
          data-votes={String(option.votes)}
        >
          <span className="bm-ml-row-fill" />
          <button
            type="button"
            aria-label={`${option.myVote ? '已投票' : '投票'} ${option.placeId}`}
            onClick={() => onVote(option.placeId, !option.myVote)}
          >
            {option.myVote ? '已投票' : '投票'}
          </button>
        </div>
      ))}
      <button type="button" onClick={onLeaderNameChange.bind(null, '小巷麵店')}>
        回報領先店家
      </button>
      <button type="button" onClick={onSwipeBrowse}>
        一起滑瀏覽
      </button>
      <button type="button" onClick={onAddPlace}>
        ＋ 新增候選餐廳
      </button>
    </section>
  ),
  MealG1ChatBar: ({ lastMessage, unread, onOpenChat }: ChatBarStubProps) => (
    <div className="bm-ml-chat-bar" data-last-message={lastMessage?.body ?? ''}>
      <span className="bm-ml-chat-title">飯局聊天</span>
      {unread > 0 ? <span className="bm-ml-unread">{unread}</span> : null}
      <button type="button" onClick={onOpenChat}>
        開啟聊天
      </button>
    </div>
  ),
}));

const MEAL_ID = '01900000-0000-7000-8000-000000000001';
const CONVERSATION_ID = '01900000-0000-7000-8000-000000000002';
const NOW = 1_800_000_000_000;

function member(overrides: Partial<MealMemberView> & Pick<MealMemberView, 'ref' | 'name'>) {
  return {
    kind: 'user' as const,
    userId: null,
    species: 'pig' as const,
    colour: 'orig' as const,
    hat: null,
    acc: null,
    role: 'member' as const,
    me: false,
    swiped: 0,
    done: false,
    etaMin: null,
    etaAt: null,
    arrivedAt: null,
    ...overrides,
  };
}

const MEMBERS: MealMemberView[] = [
  member({
    ref: 'aaaaaaaaaaaaaaaa',
    name: '阿明',
    userId: '01900000-0000-7000-8000-0000000000a1',
    role: 'host',
    me: true,
  }),
  member({
    ref: 'bbbbbbbbbbbbbbbb',
    name: '小美',
    userId: '01900000-0000-7000-8000-0000000000a2',
    species: 'taro',
    colour: 'taro',
  }),
  member({
    ref: 'cccccccccccccccc',
    name: '阿哲',
    userId: null,
    species: 'corn',
    colour: 'matcha',
  }),
];

function mealView(overrides: Partial<MealView> = {}): MealView {
  return {
    id: MEAL_ID,
    version: 3,
    serverNow: NOW,
    title: '午餐四人組',
    state: 'choosing',
    mode: 'swipe',
    meetAt: NOW + 4 * 3_600_000,
    meet: { lat: 24.957, lng: 121.24, label: '校門口', spotId: null },
    foodKeys: [],
    budgetMax: null,
    openToNearby: true,
    approvalRequired: true,
    womenOnly: false,
    sameSchoolOnly: false,
    capacity: 5,
    me: { ref: 'aaaaaaaaaaaaaaaa', role: 'host', isGuest: false },
    members: MEMBERS,
    options: [
      {
        placeId: 'p1',
        position: 0,
        score: 3,
        votes: 2,
        voterRefs: ['aaaaaaaaaaaaaaaa'],
        myVote: true,
      },
      { placeId: 'p2', position: 1, score: 2, votes: 1, voterRefs: [], myVote: false },
      { placeId: 'p3', position: 2, score: 1, votes: 0, voterRefs: [], myVote: false },
    ],
    requests: [],
    pendingInviteCount: 0,
    deck: { round: 1, opened: false, size: 3, doneCount: 0, joinedCount: 3, filtersLocked: false },
    tally: null,
    decision: null,
    place: null,
    conversationId: CONVERSATION_ID,
    canDecideNow: true,
    ...overrides,
  };
}

const DECIDED_PLACE = {
  id: 'place-a',
  name: '小巷麵店',
  category: 'noodles' as const,
  lat: 24.957,
  lng: 121.24,
  address: null,
  priceMin: 120,
  priceMax: 180,
  walkMinFromMeet: 4,
  closesAt: '21:00',
};

interface Call {
  path: string;
  input: unknown;
}

interface RenderOptions {
  /** `conversations.list` unread count for this meal's thread. */
  unread?: number;
  /** Replies for procedures the default responder does not know. */
  responder?: (path: string, input: unknown) => unknown;
}

function defaultResponse(path: string, view: MealView, options: RenderOptions): unknown {
  switch (path) {
    case 'meals.get':
      return view;
    case 'conversations.messages':
      return {
        items: [
          {
            id: '01900000-0000-7000-8000-0000000000b1',
            conversationId: CONVERSATION_ID,
            senderKey: 'u:u2',
            mine: false,
            senderName: '小美',
            kind: 'text',
            body: '我先到了',
            createdAt: NOW - 60_000,
            clientId: null,
          },
        ],
        nextCursor: null,
      };
    case 'conversations.list':
      return {
        items: [
          {
            id: CONVERSATION_ID,
            kind: 'meal',
            title: view.title,
            peer: null,
            mealId: view.id,
            mealState: view.state,
            lastMessage: null,
            unread: options.unread ?? 0,
            lastMessageAt: NOW - 60_000,
            muted: false,
          },
        ],
        nextCursor: null,
      };
    case 'friends.list':
      return { items: [], nextCursor: null };
    case 'meals.createInviteLink':
      return { path: '/j/tok-1', token: 'tok-1' };
    case 'meals.decideNow':
      return {
        decision: {
          kind: 'roulette',
          placeId: view.options[0]?.placeId ?? 'p1',
          decidedAt: NOW,
          spinStartAt: null,
          roulette: null,
        },
      };
    default:
      return { ok: true };
  }
}

/** Renders the screen at `/meal?id=…` with a stub tRPC link and a location probe. */
function renderScreen(view: MealView, options: RenderOptions = {}) {
  const calls: Call[] = [];
  const responder = options.responder ?? ((path: string) => defaultResponse(path, view, options));
  const link: TRPCLink<AppRouter> = () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      calls.push({ path: opts.op.path, input: opts.op.input });
      try {
        observer.next({ result: { data: responder(opts.op.path, opts.op.input) } });
        observer.complete();
      } catch (error) {
        observer.error(error);
      }
      return undefined;
    });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MemoryRouter initialEntries={[`/meal?id=${view.id}`]}>
          <MealScreen />
          <LocationProbe />
        </MemoryRouter>
      </TRPCProvider>
    </QueryClientProvider>,
  );
  return { calls, ...result };
}

/** Records where the screen sent the user (the shell is frameless, so no routes). */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function currentPath(): string | null {
  return screen.getByTestId('location').textContent;
}

describe('<MealScreen /> G1 shell', () => {
  it('renders the editorial header, the board and the chat bar for a live meal', async () => {
    renderScreen(mealView(), { unread: 4 });

    expect(await screen.findByText('午餐四人組')).toBeVisible();
    expect(screen.getByText('投票中')).toBeVisible();
    expect(screen.getByText('3 人')).toBeVisible();
    expect(screen.getByText('+ 邀請')).toBeVisible();
    expect(screen.getByText('LINE 連結')).toBeVisible();

    expect(document.querySelector('.bm-ml-page')).not.toBeNull();
    expect(document.querySelector('.bm-ml-nav')).not.toBeNull();
    expect(document.querySelectorAll('.bm-ml-board')).toHaveLength(1);
    expect(screen.getByText('候選餐廳')).toBeVisible();
    // The whole option list reaches the board, in order and with its tallies.
    const rows = [...document.querySelectorAll('.bm-ml-row')];
    expect(rows.map((row) => row.getAttribute('data-place-id'))).toEqual(['p1', 'p2', 'p3']);
    expect(rows.map((row) => row.getAttribute('data-votes'))).toEqual(['2', '1', '0']);
    expect(document.querySelectorAll('.bm-ml-row-fill')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '已投票 p1' })).toBeVisible();
    expect(screen.getByRole('button', { name: '投票 p2' })).toBeVisible();

    await waitFor(() => expect(document.querySelector('.bm-ml-chat-bar')).not.toBeNull());
    expect(screen.getByText('飯局聊天')).toBeVisible();
    expect(document.querySelector('.bm-ml-unread')?.textContent).toBe('4');
    expect(document.querySelector('.bm-ml-chat-bar')?.getAttribute('data-last-message')).toBe(
      '我先到了',
    );

    expect(screen.getByRole('button', { name: '確認餐廳' })).toBeEnabled();
  });

  it('passes the host status through and marks ended meals as ended', async () => {
    renderScreen(mealView({ state: 'cancelled' }));

    await screen.findByText('午餐四人組');
    const header = document.querySelector('.bm-ml-header');
    expect(header?.getAttribute('data-is-host')).toBe('true');
    expect(header?.getAttribute('data-status-kind')).toBe('ended');
    expect(screen.getByText('已取消')).toBeVisible();
    expect(screen.getByText('這個飯局已經結束了。')).toBeVisible();
    expect(document.querySelector('.bm-ml-footer')).toBeNull();
  });

  it('votes through the board with the meal id and the toggled vote', async () => {
    const view = mealView();
    const { calls } = renderScreen(view);
    await screen.findByText('午餐四人組');

    expect(screen.getByRole('button', { name: '已投票 p1' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '投票 p2' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'meals.vote',
        input: { id: MEAL_ID, placeId: 'p2', liked: true },
      }),
    );
  });

  it('toggles the unvoted filter through to the board', async () => {
    renderScreen(mealView());
    await screen.findByText('午餐四人組');

    const board = document.querySelector('.bm-ml-vote-board');
    expect(board?.getAttribute('data-unvoted-only')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: '篩選未投票' }));
    await waitFor(() =>
      expect(document.querySelector('.bm-ml-vote-board')?.getAttribute('data-unvoted-only')).toBe(
        'true',
      ),
    );
  });

  it('routes the board split actions to /choose and /place-picker', async () => {
    renderScreen(mealView());
    await screen.findByText('午餐四人組');

    fireEvent.click(screen.getByRole('button', { name: '一起滑瀏覽' }));
    await waitFor(() => expect(currentPath()).toBe(`/choose?id=${MEAL_ID}`));

    fireEvent.click(screen.getByRole('button', { name: '＋ 新增候選餐廳' }));
    await waitFor(() => expect(currentPath()).toBe(`/place-picker?meal=${MEAL_ID}`));
  });

  it('opens the meal chat from the chat bar', async () => {
    renderScreen(mealView());
    await screen.findByText('午餐四人組');

    fireEvent.click(await screen.findByRole('button', { name: '開啟聊天' }));
    await waitFor(() => expect(currentPath()).toBe(`/meal-chat?id=${MEAL_ID}`));
  });

  it('captions the footer from the tie count, the leader name and the default', async () => {
    const { unmount } = renderScreen(mealView());
    await screen.findByText('午餐四人組');
    expect(screen.getByText('由發起人確認最終用餐店家')).toBeVisible();
    unmount();

    renderScreen(
      mealView({
        options: [
          { placeId: 'p1', position: 0, score: 3, votes: 2, voterRefs: [], myVote: true },
          { placeId: 'p2', position: 1, score: 2, votes: 2, voterRefs: [], myVote: false },
        ],
      }),
    );
    expect(await screen.findByText('目前 2 家同票平手 · 確認後將啟動轉盤決定')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '回報領先店家' }));
    // The tie caption wins over the leader name while two places share the top.
    await waitFor(() =>
      expect(screen.getByText('目前 2 家同票平手 · 確認後將啟動轉盤決定')).toBeVisible(),
    );
  });

  it('shows the reported leader in the footer when the top is not tied', async () => {
    renderScreen(mealView());
    await screen.findByText('午餐四人組');

    fireEvent.click(screen.getByRole('button', { name: '回報領先店家' }));
    expect(await screen.findByText('目前「小巷麵店」領先 · 發起人可隨時定案')).toBeVisible();
  });

  it('decides through the footer CTA for the host', async () => {
    const { calls } = renderScreen(mealView());

    fireEvent.click(await screen.findByRole('button', { name: '確認餐廳' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'meals.decideNow', input: { id: MEAL_ID } }),
    );
    await waitFor(() => expect(currentPath()).toBe(`/roulette?id=${MEAL_ID}`));
  });

  it('keeps the CTA disabled for a member', async () => {
    renderScreen(mealView({ me: { ref: 'bbbbbbbbbbbbbbbb', role: 'member', isGuest: false } }));

    expect(await screen.findByRole('button', { name: '確認餐廳' })).toBeDisabled();
  });

  it('renders the decided restaurant with the roulette re-run when that decided it', async () => {
    const decidedView = mealView({
      state: 'decided',
      decision: {
        kind: 'roulette',
        placeId: 'place-a',
        decidedAt: NOW,
        spinStartAt: NOW,
        roulette: { tied: ['place-a', 'p2'], winnerId: 'place-a' },
      },
      place: DECIDED_PLACE,
    });

    const { unmount } = renderScreen(decidedView);

    await screen.findByText('小巷麵店');
    expect(screen.getByText('投票決定的餐廳')).toBeVisible();
    expect(document.querySelector('.bm-ml-decided-name')?.textContent).toBe('小巷麵店');
    expect(document.querySelector('.bm-ml-footer')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '查看餐廳資訊' }));
    await waitFor(() => expect(currentPath()).toBe('/map-place?id=place-a'));
    unmount();

    // Leaving the meal route clears the meal id, so re-render at the meal URL
    // before checking the roulette re-run link.
    renderScreen(decidedView);
    await screen.findByText('小巷麵店');
    fireEvent.click(screen.getByRole('button', { name: '再看轉盤' }));
    await waitFor(() => expect(currentPath()).toBe(`/roulette?id=${MEAL_ID}`));
  });

  it('labels a fixed-mode meal as the host-picked restaurant', async () => {
    renderScreen(mealView({ mode: 'fixed', state: 'decided', place: DECIDED_PLACE }));

    expect(await screen.findByText('已指定用餐餐廳')).toBeVisible();
    expect(document.querySelector('.bm-ml-decided-name')?.textContent).toBe('小巷麵店');
  });

  it('opens the rename, invite and share sheets from the header', async () => {
    const view = mealView();
    const { calls } = renderScreen(view);
    await screen.findByText('午餐四人組');

    fireEvent.click(screen.getByRole('button', { name: '+ 重新命名' }));
    expect(await screen.findByText('幫飯局改名')).toBeVisible();
    expect(screen.getByLabelText('飯局名稱')).toHaveValue(view.title);
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));

    fireEvent.click(await screen.findByRole('button', { name: '+ 邀請' }));
    expect(await screen.findByText('邀請朋友')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));

    fireEvent.click(await screen.findByRole('button', { name: 'LINE 連結' }));
    expect(await screen.findByText('邀請連結')).toBeVisible();
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'meals.createInviteLink', input: { id: MEAL_ID } }),
    );
  });

  it('sends the overflow menu to the meal menu', async () => {
    renderScreen(mealView());
    await screen.findByText('午餐四人組');

    fireEvent.click(screen.getByRole('button', { name: '更多' }));
    await waitFor(() => expect(currentPath()).toBe(`/meal-menu?id=${MEAL_ID}`));
  });
});
