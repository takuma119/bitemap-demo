import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TRPCClientError, createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { ThemeProvider } from '../../app/theme';
import { TRPCProvider } from '../../lib/trpc';
import { DeleteAccountScreen } from './DeleteAccountScreen';
import { MeScreen } from './MeScreen';
import { ProfileEditScreen } from './ProfileEditScreen';
import { SettingsScreen } from './SettingsScreen';

interface Call {
  path: string;
  input: unknown;
}

interface Fixture {
  school: { name: string; verified: boolean } | null;
  mockVisible?: boolean;
}

function meFixture(overrides: Fixture = { school: { name: '中原大學', verified: true } }) {
  return {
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
    school: overrides.school,
    friendFaces: [{ species: 'taro', colour: 'orig', hat: null, acc: null }],
    gender: null,
    lineId: null,
    phoneMasked: '+886 912 *** 678',
    phoneSearchable: true,
    mockVisible: overrides.mockVisible ?? true,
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
}

function renderScreen(
  ui: ReactElement,
  options: {
    path?: string;
    me?: ReturnType<typeof meFixture>;
    onMutation?: (path: string, input: unknown) => unknown;
  } = {},
) {
  const calls: Call[] = [];
  const me = options.me ?? meFixture();
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    calls.push({ path, input });
    return observable<{ result: { data: unknown } }>((observer) => {
      try {
        let data: unknown;
        if (path === 'me.get') data = me;
        else if (options.onMutation) data = options.onMutation(path, input);
        else data = { ok: true };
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
          <MemoryRouter initialEntries={[options.path ?? '/me']}>{ui}</MemoryRouter>
        </ThemeProvider>
      </TRPCProvider>
    </QueryClientProvider>,
  );

  return { calls };
}

describe('<MeScreen />', () => {
  it('renders live profile data and the school when verified', async () => {
    renderScreen(<MeScreen />);

    expect(await screen.findByText('小晴')).toBeInTheDocument();
    expect(screen.getByText(/Lv\.12 · 巷口常客/)).toBeInTheDocument();
    expect(screen.getByText(/中原大學/)).toBeInTheDocument();
  });

  it('hides the school when it is not verified', async () => {
    renderScreen(<MeScreen />, {
      me: meFixture({ school: { name: '中原大學', verified: false } }),
    });

    expect(await screen.findByText('小晴')).toBeInTheDocument();
    expect(screen.queryByText(/中原大學/)).not.toBeInTheDocument();
  });
});

describe('<SettingsScreen />', () => {
  it('calls setMockVisible with the flipped value', async () => {
    const { calls } = renderScreen(<SettingsScreen />, { path: '/settings' });

    const toggle = await screen.findByRole('switch', { name: '示範資料' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'me.setMockVisible',
        input: { on: false },
      }),
    );
  });
});

describe('<ProfileEditScreen />', () => {
  it('validates the handle live and shows a server conflict under the field', async () => {
    const { calls } = renderScreen(<ProfileEditScreen />, {
      path: '/profile-edit',
      onMutation: (path) => {
        if (path === 'me.update') {
          throw TRPCClientError.from({
            error: {
              message: '這個 ID 已經有人用了',
              code: -32603,
              data: { code: 'CONFLICT', httpStatus: 409, path: 'me.update' },
            },
          } as never);
        }
        return { ok: true };
      },
    });

    const input = await screen.findByLabelText('ID');
    expect(screen.queryByText(/只能用小寫英文/)).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'ab' } });
    expect(screen.getByText(/只能用小寫英文/)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'admin' } });
    expect(screen.getByText('這個 ID 不能使用')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled();

    fireEvent.change(input, { target: { value: 'new_handle' } });
    expect(screen.queryByText('這個 ID 不能使用')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));

    expect(await screen.findByText('這個 ID 已經有人用了')).toBeInTheDocument();
    expect(calls).toContainEqual({
      path: 'me.update',
      input: { handle: 'new_handle' },
    });
  });
});

describe('<DeleteAccountScreen />', () => {
  it('enables the coral button only for exactly 刪除', () => {
    renderScreen(<DeleteAccountScreen />, { path: '/delete-account' });

    const input = screen.getByLabelText('輸入「刪除」確認');
    const button = screen.getByRole('button', { name: '刪除帳號' });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: '删除' } });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: ' 刪除 ' } });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: '刪除' } });
    expect(button).toBeEnabled();
  });
});
