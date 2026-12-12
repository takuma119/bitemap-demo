import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TRPCClientError, createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { ThemeProvider } from '../../app/theme';
import { TRPCProvider } from '../../lib/trpc';
import { SettingsScreen } from './SettingsScreen';

interface Call {
  path: string;
  input: unknown;
}

/** The `demo.get` shape `SettingsScreen` reads: 示範資料 rows + the scenario flag. */
function demoFixture(overrides: Partial<DemoFixture> = {}): DemoFixture {
  return {
    available: true,
    scenarioAvailable: true,
    on: false,
    lat: null,
    lng: null,
    spotName: null,
    clockSpeed: 1,
    spots: [],
    ...overrides,
  };
}

interface DemoFixture {
  available: boolean;
  scenarioAvailable: boolean;
  on: boolean;
  lat: number | null;
  lng: number | null;
  spotName: string | null;
  clockSpeed: 1 | 16;
  spots: Array<{ id: string; name: string; lat: number; lng: number }>;
}

const ME = {
  userId: 'u1',
  displayName: '小晴',
  handle: 'xiaoqing',
  species: 'pig',
  colour: 'orig',
  hat: null,
  acc: null,
  budgetBand: 'any',
  visibility: 'anon',
  townId: 't1',
  town: null,
  tasteTags: [],
  onboardingDone: true,
  totalXp: 0,
  level: 12,
  xpIntoLevel: 820,
  xpToNext: 1050,
  bitesBalance: 1250,
  titleKey: 'regular',
  title: '巷口常客',
  bitesToday: 40,
  school: null,
  friendFaces: [],
  gender: null,
  lineId: null,
  phoneMasked: '+886 912 *** 678',
  phoneSearchable: true,
  mockVisible: true,
  linkedProviders: [],
  demo: { on: false, spotName: null, clockSpeed: 1 },
  counts: {
    friends: 4,
    ateWith: 3,
    passportStamped: 21,
    passportTotal: 140,
    wardrobeUnlockable: 3,
  },
  unread: { notifications: 0 },
};

function renderSettings(
  options: {
    demo?: DemoFixture;
    /** Hold the `demo.resetScenario` response until this promise resolves. */
    gate?: Promise<void>;
    failReset?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const demo = options.demo ?? demoFixture();

  const link: TRPCLink<AppRouter> = () => (opts) => {
    return observable<{ result: { data: unknown } }>((observer) => {
      const path = opts.op.path;
      calls.push({ path, input: opts.op.input });
      if (path === 'demo.resetScenario' && options.failReset === true) {
        observer.error(
          TRPCClientError.from({
            error: {
              message: 'scenario unavailable',
              code: -32603,
              data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path },
            },
          } as never),
        );
        return undefined;
      }
      let data: unknown;
      if (path === 'me.get') data = ME;
      else if (path === 'demo.get') data = demo;
      else if (path === 'auth.session') data = { userId: 'u1', role: 'user', onboardingDone: true };
      else if (path === 'demo.resetScenario') data = { ok: true, scenarioAvailable: true };
      else data = { ok: true };

      const emit = () => {
        observer.next({ result: { data } });
        observer.complete();
      };
      if (path === 'demo.resetScenario' && options.gate !== undefined) {
        void options.gate.then(emit);
      } else {
        emit();
      }
      return undefined;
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
          <MemoryRouter initialEntries={['/settings']}>
            <Routes>
              <Route path="/settings" element={<SettingsScreen />} />
              <Route path="/" element={<div>回到家</div>} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      </TRPCProvider>
    </QueryClientProvider>,
  );

  return { calls, queryClient };
}

async function openResetDialog(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /重置展示劇本/ }));
  return screen.findByRole('dialog', { name: '重置展示劇本' });
}

describe('<SettingsScreen /> 重置展示劇本', () => {
  it('offers the reset only when the staging scenario flag is on', async () => {
    renderSettings({ demo: demoFixture({ scenarioAvailable: false }) });

    expect(await screen.findByRole('switch', { name: '示範資料' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /重置展示劇本/ })).not.toBeInTheDocument();
  });

  it('offers no reset when the mock world is unavailable', async () => {
    renderSettings({ demo: demoFixture({ available: false, scenarioAvailable: true }) });

    expect(await screen.findByRole('switch', { name: '示範資料' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /重置展示劇本/ })).not.toBeInTheDocument();
  });

  it('asks for confirmation in-app and cancels without calling the mutation', async () => {
    const { calls } = renderSettings();

    const dialog = await openResetDialog();
    expect(
      within(dialog).getByText('將展示資料重設回開場狀態（小晴 Lv.12、午餐四人組投票中）？'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '重置展示劇本' })).not.toBeInTheDocument(),
    );
    expect(calls.some((call) => call.path === 'demo.resetScenario')).toBe(false);
  });

  it('resets the scenario, clears the query cache and lands on /', async () => {
    const { calls, queryClient } = renderSettings();
    queryClient.setQueryData(['bm-sentinel'], { keep: true });

    const dialog = await openResetDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: '確認重置' }));

    await waitFor(() =>
      expect(calls.some((call) => call.path === 'demo.resetScenario')).toBe(true),
    );
    expect(await screen.findByText('回到家')).toBeInTheDocument();
    // `queryClient.clear()` drops every cached query, the seeded sentinel included.
    await waitFor(() =>
      expect(
        queryClient
          .getQueryCache()
          .getAll()
          .some((query) => query.queryKey[0] === 'bm-sentinel'),
      ).toBe(false),
    );
  });

  it('disables the confirm button with 重置中… while the reset runs', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    renderSettings({ gate });

    const dialog = await openResetDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: '確認重置' }));

    const pending = await within(dialog).findByRole('button', { name: '重置中…' });
    expect(pending).toBeDisabled();

    release();
    expect(await screen.findByText('回到家')).toBeInTheDocument();
  });

  it('shows a clean error and stays on 設定 when the reset fails', async () => {
    renderSettings({ failReset: true });

    const dialog = await openResetDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: '確認重置' }));

    expect(await within(dialog).findByText('重置失敗，請再試一次')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '重置展示劇本' })).toBeInTheDocument();
    expect(screen.queryByText('回到家')).not.toBeInTheDocument();
  });
});
