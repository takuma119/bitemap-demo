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
  linkedProviders?: Array<'line' | 'google'>;
}

interface AuthConfig {
  phoneAuthProvider: 'otp';
  lineEnabled: boolean;
  googleEnabled: boolean;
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
    linkedProviders: overrides.linkedProviders ?? [],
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

function passportFixture(
  stamps: Array<{ placeId: string; name: string; category: string; countedAt: number }> = [],
) {
  return {
    areaName: '中壢',
    stamped: stamps.length,
    total: 140,
    recent: stamps,
    nextCursor: null,
    gear: [],
  };
}

function renderScreen(
  ui: ReactElement,
  options: {
    path?: string;
    me?: ReturnType<typeof meFixture>;
    passport?: ReturnType<typeof passportFixture>;
    onMutation?: (path: string, input: unknown) => unknown;
    config?: AuthConfig;
  } = {},
) {
  const calls: Call[] = [];
  const me = options.me ?? meFixture();
  const config: AuthConfig = options.config ?? {
    phoneAuthProvider: 'otp',
    lineEnabled: false,
    googleEnabled: false,
  };
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    calls.push({ path, input });
    return observable<{ result: { data: unknown } }>((observer) => {
      try {
        let data: unknown;
        if (path === 'me.get') data = me;
        else if (path === 'stamps.passport') data = options.passport ?? passportFixture();
        else if (path === 'auth.config') data = config;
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

  it('shows the real latest stamped places on the ticket, not the old sample postmarks', async () => {
    renderScreen(<MeScreen />, {
      passport: passportFixture([
        { placeId: 'p-ramen', name: '拉麵職人', category: 'ramen', countedAt: 3 },
        { placeId: 'p-bento', name: '阿嬤便當', category: 'bento', countedAt: 2 },
      ]),
    });

    expect(await screen.findByText('拉麵職人')).toBeInTheDocument();
    expect(screen.getByText('阿嬤便當')).toBeInTheDocument();
    // The four hardcoded Taipei sample postmarks must be gone for good.
    for (const sample of ['大安拉麵', '迪化老味', '夜市甜湯', '永康小籠']) {
      expect(screen.queryByText(sample)).not.toBeInTheDocument();
    }
    // Two real stamps leave two uncollected slots on the four-slot ticket.
    expect(screen.getAllByText('待解鎖')).toHaveLength(2);
  });

  it('keeps only the four most recent stamps, deduped, on the ticket', async () => {
    renderScreen(<MeScreen />, {
      passport: passportFixture([
        { placeId: 'p-old', name: '舊麵攤', category: 'noodles', countedAt: 1 },
        { placeId: 'p-new', name: '新咖哩', category: 'curry', countedAt: 9 },
        { placeId: 'p-three', name: '夜市甜湯店', category: 'dessert', countedAt: 3 },
        { placeId: 'p-four', name: '豆漿店', category: 'breakfast', countedAt: 4 },
        { placeId: 'p-five', name: '手搖杯', category: 'drink', countedAt: 5 },
        { placeId: 'p-new', name: '新咖哩', category: 'curry', countedAt: 9 },
      ]),
    });

    expect(await screen.findByText('新咖哩')).toBeInTheDocument();
    expect(screen.getByText('手搖杯')).toBeInTheDocument();
    expect(screen.getByText('豆漿店')).toBeInTheDocument();
    expect(screen.getByText('夜市甜湯店')).toBeInTheDocument();
    expect(screen.queryByText('舊麵攤')).not.toBeInTheDocument();
    expect(screen.queryByText('待解鎖')).not.toBeInTheDocument();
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

  it('opens the link modal with a link for an enabled provider and 尚未開放 otherwise', async () => {
    renderScreen(<SettingsScreen />, {
      path: '/settings',
      config: { phoneAuthProvider: 'otp', lineEnabled: true, googleEnabled: false },
    });

    fireEvent.click(await screen.findByRole('button', { name: /連結 LINE／Google/ }));

    expect(await screen.findByRole('link', { name: '連結 LINE' })).toHaveAttribute(
      'href',
      '/api/auth/line/start?mode=link',
    );
    expect(screen.getByText('尚未開放')).toBeInTheDocument();
  });

  it('shows 尚未開放 for every provider when linking is disabled', async () => {
    renderScreen(<SettingsScreen />, { path: '/settings' });

    fireEvent.click(await screen.findByRole('button', { name: /連結 LINE／Google/ }));

    await waitFor(() => expect(screen.getAllByText('尚未開放')).toHaveLength(2));
  });

  it('unlinks a linked provider through me.unlinkProvider', async () => {
    const { calls } = renderScreen(<SettingsScreen />, {
      path: '/settings',
      me: meFixture({
        school: { name: '中原大學', verified: true },
        linkedProviders: ['line'],
      }),
      onMutation: (path) =>
        path === 'me.unlinkProvider' ? { ok: true, linkedProviders: [] } : { ok: true },
    });

    fireEvent.click(await screen.findByRole('button', { name: /連結 LINE／Google/ }));
    fireEvent.click(await screen.findByRole('button', { name: '解除連結' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'me.unlinkProvider',
        input: { provider: 'line' },
      }),
    );
  });

  it('confirms a linked provider from the oauthLinked param', async () => {
    renderScreen(<SettingsScreen />, { path: '/settings?oauthLinked=line' });

    expect(await screen.findByText('已連結 LINE 帳號')).toBeInTheDocument();
  });

  it('shows the linking error from the oauthError param', async () => {
    renderScreen(<SettingsScreen />, { path: '/settings?oauthError=already_linked' });

    expect(await screen.findByText('這個帳號已被其他 BiteMap 帳號連結')).toBeInTheDocument();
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
