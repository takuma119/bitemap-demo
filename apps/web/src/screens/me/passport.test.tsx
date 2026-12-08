import type { AppRouter } from '@bitemap/server';
import { PASSPORT_PAGE_SIZE, type StampsPassportOutput } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { ThemeProvider } from '../../app/theme';
import { TRPCProvider } from '../../lib/trpc';
import { PASSPORT_GRID_COLS, PassportScreen } from './PassportScreen';

function renderPassport(fixture: StampsPassportOutput) {
  const link: TRPCLink<AppRouter> = () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      let data: unknown = null;
      if (opts.op.path === 'auth.session') {
        data = { userId: 'u1', onboardingDone: true };
      } else if (opts.op.path === 'me.get') {
        data = { userId: 'u1', townId: 't1', onboardingDone: true };
      } else if (opts.op.path === 'stamps.passport') {
        data = fixture;
      }
      observer.next({ result: { data } });
      observer.complete();
    });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const trpcClient = createTRPCClient<AppRouter>({ links: [link] });

  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
          <MemoryRouter initialEntries={['/passport']}>
            <PassportScreen />
          </MemoryRouter>
        </TRPCProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe('PassportScreen', () => {
  it('renders counts, remaining places, dashed empties to fill the last row, and unlocked gear', async () => {
    const recent = [
      { placeId: 'p1', name: '巷口拉麵', category: 'ramen' as const, countedAt: 1000 },
      { placeId: 'p2', name: '老張麵攤', category: 'noodles' as const, countedAt: 2000 },
      { placeId: 'p3', name: '豆花伯', category: 'dessert' as const, countedAt: 3000 },
      { placeId: 'p4', name: '晨光早餐', category: 'breakfast' as const, countedAt: 4000 },
      { placeId: 'p5', name: '便當王', category: 'bento' as const, countedAt: 5000 },
      { placeId: 'p6', name: '茶湯會', category: 'drink' as const, countedAt: 6000 },
      { placeId: 'p7', name: '咖哩屋', category: 'curry' as const, countedAt: 7000 },
    ];
    const fixture: StampsPassportOutput = {
      areaName: '中原商圈',
      stamped: 21,
      total: 140,
      recent,
      nextCursor: null,
      gear: [
        {
          cuisine: 'ramen',
          count: 3,
          need: 3,
          hatItemId: 'hat:ramen',
          hatName: '拉麵碗帽',
          unlocked: true,
        },
        {
          cuisine: 'dessert',
          count: 1,
          need: 3,
          hatItemId: 'hat:douhua',
          hatName: '豆花帽',
          unlocked: false,
        },
      ],
    };

    const { container } = renderPassport(fixture);

    const remaining = fixture.total - fixture.stamped;
    await waitFor(() => {
      expect(screen.getByText('中原商圈')).toBeTruthy();
    });
    expect(
      screen.getByText(`最近蓋的 ${fixture.stamped} 家 · 還有 ${remaining} 家在附近等你`),
    ).toBeTruthy();

    // Filled cells + dashed empties must fill the last row of PASSPORT_GRID_COLS.
    const filledCells = container.querySelectorAll('.bm-passport-cell');
    const emptyCells = container.querySelectorAll('.bm-passport-empty');
    expect(filledCells).toHaveLength(recent.length);
    const expectedEmpties =
      Math.max(
        PASSPORT_PAGE_SIZE,
        Math.ceil(recent.length / PASSPORT_GRID_COLS) * PASSPORT_GRID_COLS,
      ) - recent.length;
    expect(emptyCells).toHaveLength(expectedEmpties);
    expect((filledCells.length + emptyCells.length) % PASSPORT_GRID_COLS).toBe(0);

    // Gear rows show 已解鎖 when unlocked and 解鎖 {hatName} when locked.
    expect(screen.getByText(/已解鎖/)).toBeTruthy();
    expect(screen.getByText('解鎖 豆花帽')).toBeTruthy();
  });
});
