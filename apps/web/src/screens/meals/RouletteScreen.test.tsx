/** 平手轉盤: the synced tie roulette is titled 平手轉盤 in every state. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { TRPCProvider } from '../../lib/trpc';
import { RouletteScreen } from './RouletteScreen';

const idleLink: TRPCLink<AppRouter> = () => () =>
  observable<{ result: { data: unknown } }>(() => () => undefined);

describe('<RouletteScreen />', () => {
  it('is headed 平手轉盤, not 一起滑', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const client = createTRPCClient<AppRouter>({ links: [idleLink] });
    render(
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={client} queryClient={queryClient}>
          <MemoryRouter initialEntries={['/roulette']}>
            <RouletteScreen />
          </MemoryRouter>
        </TRPCProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('平手轉盤')).toBeVisible();
    expect(screen.queryByText('一起滑')).toBeNull();
    expect(screen.getByText('找不到飯局')).toBeVisible();
  });
});
