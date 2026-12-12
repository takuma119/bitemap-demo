/**
 * The approved 「Airy Floating Meal Pill」 layout of 飯局聊天 (Option 3): the
 * stacked header (title + 「{n} 人群組 · {state}」), the floating meal card with
 * its compact live arrival line, the collapsible member drawer, and the meal
 * variant of the transcript (avatar beside the name, no 你 label on my own
 * bubbles, tomato-coral outgoing).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { ChatMessage, MealView } from '@bitemap/shared';

import { TRPCProvider } from '../../lib/trpc';
import { MealChatScreen } from './MealChatScreen';

const MEAL_ID = '01900000-0000-7000-8000-000000000001';
const CONVERSATION_ID = '01900000-0000-7000-8000-000000000002';
const MY_REF = 'myrefmyrefmyref';
const AZHE_REF = 'azherefazherefaz';
const MEI_REF = 'meirefmeirefmeir';

function member(
  ref: string,
  name: string,
  extra: Partial<MealView['members'][number]> = {},
): MealView['members'][number] {
  return {
    ref,
    kind: 'user',
    userId: null,
    name,
    species: 'taro',
    colour: 'taro',
    hat: null,
    acc: null,
    role: 'member',
    me: false,
    swiped: 0,
    done: false,
    etaMin: null,
    etaAt: null,
    arrivedAt: null,
    ...extra,
  };
}

function meal(overrides: Partial<MealView> = {}): MealView {
  return {
    id: MEAL_ID,
    version: 1,
    serverNow: Date.now(),
    title: '午餐四人組',
    state: 'decided',
    mode: 'fixed',
    meetAt: Date.now() + 30 * 60_000,
    meet: { lat: 24.957, lng: 121.24, label: '校門口', spotId: null },
    foodKeys: [],
    budgetMax: null,
    openToNearby: true,
    approvalRequired: false,
    womenOnly: false,
    sameSchoolOnly: false,
    capacity: 4,
    me: { ref: MY_REF, role: 'host', isGuest: false },
    members: [
      member(MY_REF, '我', { role: 'host', me: true }),
      member(AZHE_REF, '阿哲', { arrivedAt: Date.now() - 60_000 }),
      member(MEI_REF, '小美', { etaMin: 3, etaAt: Date.now() }),
    ],
    options: [],
    requests: [],
    pendingInviteCount: 0,
    deck: { round: 1, opened: true, size: 0, doneCount: 3, joinedCount: 3, filtersLocked: false },
    tally: null,
    decision: null,
    place: {
      id: '01900000-0000-7000-8000-000000000003',
      name: '巷口濃湯拉麵',
      category: 'noodles',
      lat: 24.958,
      lng: 121.241,
      address: null,
      priceMin: 120,
      priceMax: 200,
      walkMinFromMeet: 4,
      closesAt: '21:00',
    },
    conversationId: CONVERSATION_ID,
    canDecideNow: false,
    ...overrides,
  };
}

function message(overrides: Partial<ChatMessage>): ChatMessage {
  const now = Date.now();
  return {
    id: '01900000-0000-7000-8000-000000000011',
    conversationId: CONVERSATION_ID,
    senderKey: AZHE_REF,
    mine: false,
    senderName: '阿哲',
    kind: 'text',
    body: '我先幫大家佔位了！',
    createdAt: now - 60_000,
    clientId: null,
    ...overrides,
  };
}

const MESSAGES: ChatMessage[] = [
  message({}),
  message({
    id: '01900000-0000-7000-8000-000000000012',
    senderKey: MY_REF,
    mine: true,
    senderName: '你',
    body: '太好了，我剛過校門口～',
    createdAt: Date.now() - 30_000,
  }),
];

function createLink(): TRPCLink<AppRouter> {
  return () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      const data =
        opts.op.path === 'auth.session'
          ? { userId: 'u1', role: 'user', onboardingDone: true }
          : opts.op.path === 'guest.session'
            ? null
            : opts.op.path === 'meals.get'
              ? meal()
              : opts.op.path === 'conversations.messages'
                ? { items: MESSAGES, nextCursor: null }
                : { ok: true };
      observer.next({ result: { data } });
      observer.complete();
      return undefined;
    });
}

function renderChat() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [createLink()] });
  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MemoryRouter initialEntries={[`/meal-chat?id=${MEAL_ID}`]}>
          <MealChatScreen />
        </MemoryRouter>
      </TRPCProvider>
    </QueryClientProvider>,
  );
}

describe('<MealChatScreen /> meal pill layout', () => {
  it('stacks the header, the floating meal card and its arrival line', async () => {
    const { container } = renderChat();

    await waitFor(() => expect(container.querySelector('.bm-mc-card')).not.toBeNull());

    const header = container.querySelector('.bm-mc-hd');
    expect(header).not.toBeNull();
    expect(header?.querySelector('.bm-mc-title')?.textContent).toBe('午餐四人組');
    expect(header?.querySelector('.bm-mc-sub')?.textContent).toBe('3 人群組 · 進行中');
    expect(header?.querySelector('button[data-back]')?.getAttribute('aria-label')).toBe('返回');
    expect(header?.querySelector('button[aria-label="更多"]')).not.toBeNull();

    const card = container.querySelector('.bm-mc-card')!;
    expect(card.querySelector('.bm-mc-place')?.textContent).toBe('巷口濃湯拉麵');
    const meta = card.querySelector('.bm-mc-meta')?.textContent ?? '';
    // the day label is 今天/明天/M/D depending on the wall clock; the rest is fixed
    expect(meta).toMatch(/^\S+ \d{2}:\d{2} · 3 人 · 步行 4 分$/);
    // the one-line arrival summary puts arrivals first, then the smallest ETA
    const status = card.querySelector('.bm-mc-status')!;
    expect(status.querySelectorAll('.eta')).toHaveLength(2);
    expect(status.textContent).toContain('阿哲 已到 ✓');
    expect(status.textContent).toContain('小美 3 分');
    expect(card.querySelector('.bm-mc-dot')).not.toBeNull();
    expect(screen.getByRole('button', { name: '導航' })).toBeVisible();
  });

  it('keeps the member drawer collapsed until the chevron is tapped', async () => {
    const { container } = renderChat();
    await waitFor(() => expect(container.querySelector('.bm-mc-card')).not.toBeNull());

    const toggle = container.querySelector('.bm-mc-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('展開成員動態');
    expect(container.querySelector('.bm-mc-card-drawer')).toBeNull();

    fireEvent.click(toggle);

    const openToggle = container.querySelector('.bm-mc-toggle')!;
    expect(openToggle.getAttribute('aria-expanded')).toBe('true');
    expect(openToggle.getAttribute('aria-label')).toBe('收合成員動態');
    const drawer = container.querySelector('.bm-mc-card-drawer')!;
    expect(drawer).not.toBeNull();
    // the drawer is the full §11.1 chip row, one chip per member
    expect(drawer.querySelectorAll('.bm-plan-chips .eta')).toHaveLength(3);
    expect(drawer.textContent).toContain('小美 3 分');
    expect(drawer.textContent).toContain('阿哲 已到 ✓');
  });

  it('reads the transcript as meal bubbles with the leaf arrival chip', async () => {
    const { container } = renderChat();

    await waitFor(() => expect(screen.getByText('我先幫大家佔位了！')).toBeVisible());

    const incoming = container.querySelector('.chat .msg.bm-mc-msg:not(.me)')!;
    expect(incoming).not.toBeNull();
    expect(incoming.querySelector('.bm-mc-av')).not.toBeNull();
    expect(incoming.querySelector('.bm-mc-col .n')?.textContent).toBe('阿哲');
    expect(incoming.querySelector('.bb')?.textContent).toBe('我先幫大家佔位了！');

    const outgoing = container.querySelector('.chat .msg.me.bm-mc-msg')!;
    expect(outgoing).not.toBeNull();
    expect(outgoing.querySelector('.bb')?.textContent).toBe('太好了，我剛過校門口～');
    // the 你 label is no longer drawn beside my bubble
    expect(outgoing.querySelector('.bm-mc-col')).toBeNull();
    expect(outgoing.querySelector('.n.bm-mc-sr')?.textContent).toBe('你');

    const arrive = container.querySelector('.sugg .bm-mc-arrive-chip')!;
    expect(arrive).not.toBeNull();
    expect(arrive.textContent).toBe('我到了');
    expect(container.querySelectorAll('.sugg .chip')).toHaveLength(5);
  });
});
