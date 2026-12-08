import type { AppRouter } from '@bitemap/server';
import type { MeCardOutput } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { ThemeProvider } from '../../app/theme';
import { TRPCProvider } from '../../lib/trpc';
import { BiteCardScreen } from './BiteCardScreen';

const MY_CARD: MeCardOutput = {
  userId: '01950000-0000-7000-8000-000000000001',
  isMe: true,
  displayName: '小晴',
  handle: 'xiaoqing',
  school: null,
  species: 'pig',
  colour: 'orig',
  hat: null,
  acc: null,
  level: 12,
  titleKey: 'regular',
  tasteTags: ['ramen', 'late_night', 'dessert'],
  stats: { stamps: 48, cuisines: 11, meals: 9 },
};

const FRIEND_ID = '01950000-0000-7000-8000-000000000002';

const FRIEND_CARD: MeCardOutput = {
  userId: FRIEND_ID,
  isMe: false,
  displayName: '阿哲',
  handle: 'azhe',
  school: '中原大學',
  species: 'taro',
  colour: 'taro',
  hat: null,
  acc: null,
  level: 15,
  titleKey: 'late_night',
  tasteTags: ['curry'],
  stats: { stamps: 64, cuisines: 12, meals: 14 },
};

describe('BiteCardScreen', () => {
  it('hides school when null and calls me.card with friend userId when switching', async () => {
    const cardInputs: unknown[] = [];

    const link: TRPCLink<AppRouter> = () => (opts) =>
      observable<{ result: { data: unknown } }>((observer) => {
        let data: unknown = null;
        if (opts.op.path === 'auth.session') {
          data = { userId: MY_CARD.userId, onboardingDone: true };
        } else if (opts.op.path === 'friends.list') {
          data = {
            items: [
              {
                userId: FRIEND_ID,
                displayName: '阿哲',
                handle: 'azhe',
                species: 'taro',
                colour: 'taro',
                hat: null,
                acc: null,
                titleKey: 'late_night',
                ateTogether: 2,
                newConnection: false,
                since: 1000,
              },
            ],
          };
        } else if (opts.op.path === 'me.card') {
          cardInputs.push(opts.op.input);
          const requestedId = (opts.op.input as { userId?: string } | undefined)?.userId;
          data = requestedId === FRIEND_ID ? FRIEND_CARD : MY_CARD;
        } else if (opts.op.path === 'me.get') {
          data = {
            userId: MY_CARD.userId,
            species: 'pig',
            colour: 'orig',
            hat: null,
            acc: null,
          };
        }
        observer.next({ result: { data } });
        observer.complete();
      });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const trpcClient = createTRPCClient<AppRouter>({ links: [link] });

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
            <MemoryRouter initialEntries={['/bitecard']}>
              <BiteCardScreen />
            </MemoryRouter>
          </TRPCProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('小晴')).toBeTruthy();
    });
    // School is null on MY_CARD, so no school name or separator dot appears next to @handle.
    expect(screen.getByText('@xiaoqing').textContent).toBe('@xiaoqing');

    // Switch to friend segment.
    fireEvent.click(screen.getByRole('button', { name: '阿哲' }));

    await waitFor(() => {
      expect(screen.getByText('阿哲', { selector: 'b' })).toBeTruthy();
    });
    expect(cardInputs).toContainEqual({ userId: FRIEND_ID });
    expect(screen.getByText(/中原大學/)).toBeTruthy();
  });
});
