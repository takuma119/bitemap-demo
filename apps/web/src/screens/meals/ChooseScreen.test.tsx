/**
 * 一起滑 swipe-to-vote: the deck and /meal share `meals.vote`, so a right swipe
 * or 想吃 casts a vote, a left swipe or 先跳過 withdraws mine (and never touches
 * somebody else's), and the card badge mirrors the live tally.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { MealDeckOutput, MealView } from '@bitemap/shared';

import { TRPCProvider } from '../../lib/trpc';
import { ChooseScreen } from './ChooseScreen';

const MEAL_ID = '01900000-0000-7000-8000-000000000001';
const CURRY = '01900000-0000-7000-8000-000000000010';
const RAMEN = '01900000-0000-7000-8000-000000000011';
const MEMBER_REF = 'abcdefghijklmnop';
const FRIEND_REF = 'ponmlkjihgfedcba';

interface Call {
  path: string;
  type: string;
  input: unknown;
}

function meal(overrides: Partial<MealView> = {}): MealView {
  return {
    id: MEAL_ID,
    version: 1,
    serverNow: 1_800_000_000_000,
    title: '午餐四人組',
    state: 'choosing',
    mode: 'swipe',
    meetAt: 1_800_003_600_000,
    meet: { lat: 24.957, lng: 121.24, label: '校門口', spotId: null },
    foodKeys: [],
    budgetMax: null,
    openToNearby: true,
    approvalRequired: true,
    womenOnly: false,
    sameSchoolOnly: false,
    capacity: 5,
    me: { ref: MEMBER_REF, role: 'member', isGuest: false },
    members: [
      {
        ref: MEMBER_REF,
        kind: 'user',
        userId: '01900000-0000-7000-8000-000000000002',
        name: '阿明',
        species: 'taro',
        colour: 'taro',
        hat: null,
        acc: null,
        role: 'host',
        me: true,
        swiped: 0,
        done: false,
        etaMin: null,
        etaAt: null,
        arrivedAt: null,
      },
      {
        ref: FRIEND_REF,
        kind: 'user',
        userId: '01900000-0000-7000-8000-000000000003',
        name: '小美',
        species: 'pudding',
        colour: 'taro',
        hat: null,
        acc: null,
        role: 'member',
        me: false,
        swiped: 1,
        done: false,
        etaMin: null,
        etaAt: null,
        arrivedAt: null,
      },
    ],
    options: [
      {
        placeId: CURRY,
        position: 0,
        score: 0.8,
        votes: 2,
        voterRefs: [FRIEND_REF],
        myVote: false,
      },
      {
        placeId: RAMEN,
        position: 1,
        score: 0.5,
        votes: 1,
        voterRefs: [],
        myVote: false,
      },
    ],
    requests: [],
    pendingInviteCount: 0,
    deck: {
      round: 1,
      opened: true,
      size: 2,
      doneCount: 1,
      joinedCount: 2,
      filtersLocked: false,
    },
    tally: null,
    decision: null,
    place: null,
    conversationId: '01900000-0000-7000-8000-000000000004',
    canDecideNow: false,
    ...overrides,
  };
}

function deck(): MealDeckOutput {
  return {
    round: 1,
    fewMatches: false,
    serverNow: 1_800_000_000_000,
    mySwipes: [],
    taught: true,
    cards: [
      {
        placeId: CURRY,
        position: 0,
        name: '巷口咖哩',
        category: 'curry',
        address: '中山路 12 號',
        lat: 24.957,
        lng: 121.24,
        walkMin: 4,
        priceMin: 120,
        priceMax: 180,
        openAtMeet: true,
        closesAtMeet: '21:00',
        why: '香料味重，加飯免費',
        rating: 4.5,
        ratingCount: 120,
        friendSignal: null,
      },
      {
        placeId: RAMEN,
        position: 1,
        name: '拉麵職人',
        category: 'ramen',
        address: '中山路 20 號',
        lat: 24.958,
        lng: 121.241,
        walkMin: 6,
        priceMin: 180,
        priceMax: 260,
        openAtMeet: true,
        closesAtMeet: '22:00',
        why: '豚骨濃，叉燒厚切',
        rating: 4.2,
        ratingCount: 80,
        friendSignal: null,
      },
    ],
  };
}

function renderChoose(view: MealView): { calls: Call[]; container: HTMLElement } {
  const calls: Call[] = [];
  const link: TRPCLink<AppRouter> = () => (opts) => {
    calls.push({ path: opts.op.path, type: opts.op.type, input: opts.op.input });
    const data =
      opts.op.path === 'meals.vote'
        ? { liked: (opts.op.input as { liked: boolean }).liked, version: 2 }
        : opts.op.path === 'meals.deck'
          ? deck()
          : view;
    return observable<{ result: { data: unknown } }>((observer) => {
      observer.next({ result: { data } });
      observer.complete();
    });
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MemoryRouter initialEntries={[`/choose?id=${MEAL_ID}`]}>
          <ChooseScreen />
        </MemoryRouter>
      </TRPCProvider>
    </QueryClientProvider>,
  );
  return { calls, container: result.container };
}

function voteCalls(calls: Call[]): Call[] {
  return calls.filter((call) => call.path === 'meals.vote');
}

function frontPlaceId(container: HTMLElement): string | null {
  return container.querySelector('.dk.front')?.getAttribute('data-place-id') ?? null;
}

describe('<ChooseScreen /> swipe-to-vote', () => {
  it('shows the live tally, the swipe hint and the way back to the meal', async () => {
    renderChoose(meal());

    expect(await screen.findByText('巷口咖哩')).toBeVisible();
    expect(screen.getAllByText('2 票').length).toBeGreaterThan(0);
    expect(screen.getByText('左滑跳過 · 右滑投票')).toBeVisible();
    expect(screen.getByRole('button', { name: '回飯局看票數' })).toBeVisible();
    expect(screen.getByRole('button', { name: '想吃' })).toBeVisible();
    expect(screen.getByRole('button', { name: '先跳過' })).toBeVisible();
  });

  it('marks my own vote on the badge', async () => {
    const view = meal();
    view.options[0]!.myVote = true;
    view.options[0]!.votes = 2;
    renderChoose(view);

    expect(await screen.findByText('已投票 · 2 票')).toBeVisible();
  });

  it('casts a like vote when 想吃 taps a place I have not voted for', async () => {
    const { calls } = renderChoose(meal());

    fireEvent.click(await screen.findByRole('button', { name: '想吃' }));

    await waitFor(() => expect(voteCalls(calls)).toHaveLength(1));
    expect(voteCalls(calls)[0]?.input).toEqual({ id: MEAL_ID, placeId: CURRY, liked: true });
    expect(voteCalls(calls)[0]?.type).toBe('mutation');
  });

  it('never withdraws my existing vote on 想吃', async () => {
    const view = meal();
    view.options[0]!.myVote = true;
    const { calls, container } = renderChoose(view);
    expect(await screen.findByText('巷口咖哩')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '想吃' }));

    // Only the advance happens: no vote mutation, and the next card moves up.
    await waitFor(() => expect(frontPlaceId(container)).toBe(RAMEN));
    expect(voteCalls(calls)).toHaveLength(0);
  });

  it('withdraws my vote when 先跳過 leaves a place I had voted for', async () => {
    const view = meal();
    view.options[0]!.myVote = true;
    const { calls } = renderChoose(view);

    fireEvent.click(await screen.findByRole('button', { name: '先跳過' }));

    await waitFor(() => expect(voteCalls(calls)).toHaveLength(1));
    expect(voteCalls(calls)[0]?.input).toEqual({ id: MEAL_ID, placeId: CURRY, liked: false });
  });

  it('just advances when 先跳過 skips a place nobody voted for', async () => {
    const { calls, container } = renderChoose(meal());

    fireEvent.click(await screen.findByRole('button', { name: '先跳過' }));

    await waitFor(() => expect(frontPlaceId(container)).toBe(RAMEN));
    expect(voteCalls(calls)).toHaveLength(0);
  });

  it('casts a like vote on a right swipe and advances to the next card', async () => {
    const { calls, container } = renderChoose(meal());
    expect(await screen.findByText('巷口咖哩')).toBeVisible();

    const front = container.querySelector('.dk.front');
    if (front === null) throw new Error('the front card is missing');
    fireEvent.pointerDown(front, { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(front, { pointerId: 1, clientX: 60 });
    // The 想吃！ stamp shows while the card is dragged right.
    const stamp = screen.getAllByText('想吃！')[0];
    expect(stamp).toBeDefined();
    expect(Number(stamp!.style.opacity)).toBeGreaterThan(0);
    fireEvent.pointerMove(front, { pointerId: 1, clientX: 120 });
    fireEvent.pointerUp(front, { pointerId: 1, clientX: 120 });

    await waitFor(() => expect(voteCalls(calls)).toHaveLength(1));
    expect(voteCalls(calls)[0]?.input).toEqual({ id: MEAL_ID, placeId: CURRY, liked: true });
    await waitFor(() => expect(frontPlaceId(container)).toBe(RAMEN));
  });

  it('stays read-only once the meal is decided', async () => {
    renderChoose(meal({ state: 'decided' }));

    expect(await screen.findByText('投票已結束 · 僅供瀏覽')).toBeVisible();
    expect(await screen.findByText('巷口咖哩')).toBeVisible();
    expect(screen.getByRole('button', { name: '想吃' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '先跳過' })).toBeDisabled();
  });
});
