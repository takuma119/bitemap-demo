import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { WardrobeCatalogOutput } from '@bitemap/shared';

import { ThemeProvider } from '../../app/theme';
import { TRPCProvider } from '../../lib/trpc';
import { WardrobeScreen, selectedKey, wardrobeCellLabel } from './WardrobeScreen';

interface Call {
  path: string;
  input: unknown;
}

function item(
  id: string,
  overrides: Partial<WardrobeCatalogOutput['items'][number]> = {},
): WardrobeCatalogOutput['items'][number] {
  const [kind, key] = id.split(':') as ['species' | 'colour' | 'hat' | 'acc', string];
  return {
    id,
    kind,
    key,
    zh: id,
    price: null,
    owned: false,
    equipped: false,
    buyable: false,
    affordable: false,
    unlock: null,
    ...overrides,
  };
}

function catalogFixture(): WardrobeCatalogOutput {
  return {
    balance: 500,
    level: 6,
    accSlotUnlocked: true,
    equipped: { species: 'pig', colour: 'orig', hat: 'ramen', acc: null },
    items: [
      item('species:pig', { zh: '小火豬', price: 600, owned: true, equipped: true }),
      item('species:taro', { zh: '芋頭', price: 600, buyable: true, affordable: true }),
      item('colour:orig', { zh: '原味', price: 300, owned: true, equipped: true }),
      item('colour:taro', { zh: '芋頭色', price: 300, buyable: true, affordable: true }),
      item('hat:ramen', {
        zh: '拉麵碗帽',
        price: 450,
        owned: true,
        equipped: true,
        unlock: { kind: 'cuisine_stamps', have: 1, need: 3 },
      }),
      item('hat:bento', {
        zh: '便當盒帽',
        price: 450,
        owned: true,
        unlock: { kind: 'cuisine_stamps', have: 1, need: 3 },
      }),
      item('hat:chicken', {
        zh: '雞排帽',
        price: 450,
        buyable: true,
        unlock: { kind: 'cuisine_stamps', have: 0, need: 3 },
      }),
      item('hat:boba', {
        zh: '珍奶杯帽',
        price: 450,
        buyable: true,
        unlock: { kind: 'cuisine_stamps', have: 3, need: 3 },
      }),
      item('acc:chopsticks', { zh: '筷子髮夾', price: 250, buyable: true, affordable: true }),
    ],
  };
}

function renderWardrobe(onMutation?: (path: string, input: unknown) => unknown) {
  const calls: Call[] = [];
  const catalog = catalogFixture();
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    calls.push({ path, input });
    return observable<{ result: { data: unknown } }>((observer) => {
      try {
        let data: unknown;
        if (path === 'auth.session') data = { onboardingDone: true, userId: 'u1' };
        else if (path === 'wardrobe.catalog') data = catalog;
        else if (path === 'wardrobe.equip') data = catalog.equipped;
        else if (path === 'wardrobe.buy') data = { itemId: 'hat:boba', balance: 50 };
        else data = onMutation?.(path, input) ?? { ok: true };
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

  render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <ThemeProvider>
          <MemoryRouter initialEntries={['/wardrobe']}>
            <WardrobeScreen />
          </MemoryRouter>
        </ThemeProvider>
      </TRPCProvider>
    </QueryClientProvider>,
  );

  return { calls };
}

function cell(name: RegExp): HTMLElement {
  return screen.getByRole('button', { name });
}

describe('<WardrobeScreen />', () => {
  it('renders the equipped, owned, price and unlock-progress labels', async () => {
    renderWardrobe();
    await screen.findByText('拉麵碗帽');

    expect(within(cell(/拉麵碗帽/)).getByText('穿著中')).toBeTruthy();
    expect(within(cell(/便當盒帽/)).getByText('已擁有')).toBeTruthy();
    // 雞排帽 has not met its 小吃 rule yet: progress, not the price.
    expect(within(cell(/雞排帽/)).getByText('小吃 0/3')).toBeTruthy();
    // 珍奶杯帽's rule is met, so it can be bought at its price.
    expect(within(cell(/珍奶杯帽/)).getByText('450')).toBeTruthy();
  });

  it('switches tabs and shows the selected kind in catalog order', async () => {
    renderWardrobe();
    await screen.findByText('拉麵碗帽');

    fireEvent.click(screen.getByRole('button', { name: '種類' }));
    expect(await screen.findByText('小火豬')).toBeTruthy();
    expect(within(cell(/芋頭/)).getByText('600')).toBeTruthy();
    expect(screen.queryByText('拉麵碗帽')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '配件' }));
    expect(await screen.findByText('筷子髮夾')).toBeTruthy();
    expect(within(cell(/筷子髮夾/)).getByText('250')).toBeTruthy();
  });

  it('disables the unlock button for an unaffordable item', async () => {
    renderWardrobe();
    await screen.findByText('拉麵碗帽');

    // 雞排帽 is priced at 450 but not yet affordable in the fixture.
    fireEvent.click(cell(/雞排帽/));
    expect(screen.getByRole('button', { name: /用 450 Bites 解鎖/ })).toBeDisabled();
  });

  it('locks the accessory slot below its level', () => {
    const label = wardrobeCellLabel(item('acc:lantern'), catalogFixture().equipped, false);
    expect(label).toEqual({ text: 'Lv.5 解鎖配件欄', tone: 'progress', dim: true });
  });

  it('sends only the fields that changed when 完成 is tapped', async () => {
    const { calls } = renderWardrobe();
    await screen.findByText('拉麵碗帽');

    fireEvent.click(cell(/便當盒帽/));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(calls.filter((call) => call.path === 'wardrobe.equip')).toHaveLength(1);
    });
    const equip = calls.find((call) => call.path === 'wardrobe.equip');
    expect(equip?.input).toEqual({ hat: 'bento' });
  });

  it('reports the equipped key and the pending selection helpers', () => {
    const equipped = catalogFixture().equipped;
    expect(selectedKey(equipped, 'hat')).toBe('ramen');
    expect(selectedKey(equipped, 'acc')).toBeNull();
  });
});
