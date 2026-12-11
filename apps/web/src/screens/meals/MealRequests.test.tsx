/** WP4.6: the host's join-request rows, their optimistic removal and recovery. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import { MEAL_ERRORS, type MealView } from '@bitemap/shared';

import { TRPCProvider } from '../../lib/trpc';
import { MealRequests } from './MealRequests';

interface Call {
  path: string;
  input: unknown;
}

function meal(overrides: Partial<MealView> = {}): MealView {
  return {
    id: '01900000-0000-7000-8000-000000000001',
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
    me: { ref: 'abcdefghijklmnop', role: 'host', isGuest: false },
    members: [],
    options: [],
    requests: [
      {
        ref: 'ponmlkjihgfedcba',
        alias: '小美',
        species: 'taro',
        colour: 'taro',
        hat: null,
        acc: null,
        titleKey: 'newbie',
        requestedAt: 1_800_000_000_000 - 5 * 60_000,
      },
    ],
    pendingInviteCount: 0,
    deck: { round: 1, opened: false, size: 0, doneCount: 0, joinedCount: 1, filtersLocked: false },
    tally: null,
    decision: null,
    place: null,
    conversationId: '01900000-0000-7000-8000-000000000002',
    canDecideNow: false,
    ...overrides,
  };
}

function renderRequests(
  view: MealView,
  onMutation?: (path: string, input: unknown) => unknown,
): { calls: Call[]; container: HTMLElement } {
  const calls: Call[] = [];
  const link: TRPCLink<AppRouter> = () => (opts) => {
    calls.push({ path: opts.op.path, input: opts.op.input });
    return observable<{ result: { data: unknown } }>((observer) => {
      try {
        const data = onMutation ? onMutation(opts.op.path, opts.op.input) : { status: 'joined' };
        observer.next({ result: { data } });
        observer.complete();
      } catch (error) {
        observer.error(error);
      }
    });
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MemoryRouter>
          <MealRequests meal={view} />
        </MemoryRouter>
      </TRPCProvider>
    </QueryClientProvider>,
  );
  return { calls, container: result.container };
}

describe('<MealRequests />', () => {
  it('renders nothing for a non-host', () => {
    const view = meal({ me: { ref: 'abcdefghijklmnop', role: 'member', isGuest: false } });
    const { container } = renderRequests(view);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when there are no requests', () => {
    const { container } = renderRequests(meal({ requests: [] }));
    expect(container).toBeEmptyDOMElement();
  });

  it('approves with the request ref and removes the row', async () => {
    const { calls } = renderRequests(meal());
    expect(screen.getByText('小美')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '同意' }));

    await waitFor(() => expect(screen.queryByText('小美')).toBeNull());
    expect(calls).toEqual([
      {
        path: 'meals.approveJoin',
        input: {
          id: '01900000-0000-7000-8000-000000000001',
          ref: 'ponmlkjihgfedcba',
          approve: true,
        },
      },
    ]);
  });

  it('declines with approve false', async () => {
    const { calls } = renderRequests(meal());
    fireEvent.click(screen.getByRole('button', { name: '婉拒' }));

    await waitFor(() => expect(screen.queryByText('小美')).toBeNull());
    expect(calls[0]?.input).toEqual({
      id: '01900000-0000-7000-8000-000000000001',
      ref: 'ponmlkjihgfedcba',
      approve: false,
    });
  });

  it('brings the row back and shows the server message when approving fails', async () => {
    renderRequests(meal(), () => {
      throw new Error(MEAL_ERRORS.MEAL_FULL);
    });
    fireEvent.click(screen.getByRole('button', { name: '同意' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(MEAL_ERRORS.MEAL_FULL),
    );
    expect(screen.getByText('小美')).toBeVisible();
    expect(screen.getByRole('button', { name: '同意' })).toBeVisible();
  });
});
