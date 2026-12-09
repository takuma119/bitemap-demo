import type { PhoneAuthConfig } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  PendingPhoneSignIn,
  PhoneAuthClient,
  PhoneAuthClientLoader,
} from '../../auth/phoneAuthClient';
import { loadFirebasePhoneClient, PhoneAuthLoaderContext } from '../../auth/phoneAuthClient';
import { OnboardCodeScreen } from './OnboardCodeScreen';
import { OnboardingProvider, useOnboarding } from './OnboardingContext';

const mockNavigate = vi.fn();
const mockVerifyOtp = vi.fn<(input: unknown) => Promise<{ isNew: boolean }>>();
const mockVerifyFirebase = vi.fn<(input: unknown) => Promise<{ isNew: boolean }>>();
const mockRequestOtp = vi.fn();
let mockConfig: PhoneAuthConfig;
let mockSession: { userId: string; onboardingDone: boolean } | null;

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/trpc', () => ({
  useTRPC: () => ({
    auth: {
      config: {
        queryOptions: () => ({
          queryKey: [['auth', 'config'], { type: 'query' }],
          queryFn: () => Promise.resolve(mockConfig),
        }),
      },
      session: {
        queryKey: () => [['auth', 'session'], { type: 'query' }],
        queryOptions: () => ({
          queryKey: [['auth', 'session'], { type: 'query' }],
          queryFn: () => Promise.resolve(mockSession),
        }),
      },
      verifyOtp: {
        mutationOptions: (opts: Record<string, unknown> = {}) => ({
          mutationFn: (input: unknown) => mockVerifyOtp(input),
          ...opts,
        }),
      },
      verifyFirebasePhone: {
        mutationOptions: (opts: Record<string, unknown> = {}) => ({
          mutationFn: (input: unknown) => mockVerifyFirebase(input),
          ...opts,
        }),
      },
      requestOtp: {
        mutationOptions: (opts: Record<string, unknown> = {}) => ({
          mutationFn: (input: unknown) => {
            mockRequestOtp(input);
            return Promise.resolve({ resendAt: 1, expiresAt: 2 });
          },
          ...opts,
        }),
      },
    },
  }),
}));

const FIREBASE_CONFIG: PhoneAuthConfig = {
  phoneAuthProvider: 'firebase',
  lineEnabled: false,
  googleEnabled: false,
  firebase: { apiKey: 'test-key', authDomain: 'test.firebaseapp.com', projectId: 'test-proj' },
};

interface SeedOptions {
  sendStatus?: 'idle' | 'sending' | 'sent' | 'error';
  sendError?: string | null;
  pendingPromise?: Promise<PendingPhoneSignIn | null> | null;
  phoneAuthClient?: PhoneAuthClient | null;
  loader?: PhoneAuthClientLoader;
}

/** Seeds the visit the way the phone step would, then shows the code step. */
function Seed({
  pending,
  sendStatus,
  sendError,
  pendingPromise,
  phoneAuthClient,
}: { pending: PendingPhoneSignIn | null } & SeedOptions) {
  const {
    setPhone,
    setPendingSignIn,
    setSendStatus,
    setSendError,
    setPendingSendPromise,
    setPhoneAuthClient,
  } = useOnboarding();
  const [ready, setReady] = useState(false);

  const seedNow = () => {
    setPhone('0912345678', {
      resendAt: Date.now() + 60_000,
      expiresAt: Date.now() + 5 * 60_000,
    });
    setPendingSignIn(pending);
    if (sendStatus !== undefined) setSendStatus(sendStatus);
    if (sendError !== undefined) setSendError(sendError);
    if (pendingPromise !== undefined) setPendingSendPromise(pendingPromise);
    if (phoneAuthClient !== undefined) setPhoneAuthClient(phoneAuthClient);
    setReady(true);
  };

  if (!ready) {
    return (
      <button type="button" onClick={seedNow}>
        seed
      </button>
    );
  }
  return <OnboardCodeScreen />;
}

function setup(pending: PendingPhoneSignIn | null, options: SeedOptions = {}) {
  const { loader, ...seedOptions } = options;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <PhoneAuthLoaderContext.Provider value={loader ?? loadFirebasePhoneClient}>
        <OnboardingProvider>
          <MemoryRouter initialEntries={['/onboard-code']}>
            <Seed pending={pending} {...seedOptions} />
          </MemoryRouter>
        </OnboardingProvider>
      </PhoneAuthLoaderContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'seed' }));
  return utils;
}

/**
 * Waits until the screen has read `auth.config` and switched to Firebase mode;
 * the dev-code fill button only exists in OTP mode.
 */
async function firebaseReady() {
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '自動填入' })).not.toBeInTheDocument(),
  );
}

/** Types six digits and waits out the component's 450 ms completion delay. */
async function enterCode(code: string) {
  fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: code } });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
}

function pendingSignIn(confirm: PendingPhoneSignIn['confirm']): PendingPhoneSignIn {
  return { confirm };
}

describe('OnboardCodeScreen in Firebase mode', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockVerifyOtp.mockReset();
    mockVerifyFirebase.mockReset();
    mockRequestOtp.mockReset();
    mockConfig = FIREBASE_CONFIG;
    mockSession = { userId: 'u-1', onboardingDone: false };
  });

  it('confirms once, posts the ID token and continues to the creature step', async () => {
    const confirm = vi.fn(() => Promise.resolve('fake-id-token'));
    mockVerifyFirebase.mockResolvedValue({ isNew: true });
    setup(pendingSignIn(confirm));

    await firebaseReady();
    await enterCode('123456');

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboard-creature'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith('123456');
    expect(mockVerifyFirebase).toHaveBeenCalledTimes(1);
    expect(mockVerifyFirebase).toHaveBeenCalledWith({ idToken: 'fake-id-token' });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('returns a known user to the map', async () => {
    const confirm = vi.fn(() => Promise.resolve('fake-id-token'));
    mockVerifyFirebase.mockResolvedValue({ isNew: false });
    mockSession = { userId: 'u-1', onboardingDone: true };
    setup(pendingSignIn(confirm));

    await firebaseReady();
    await enterCode('123456');

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'));
  });

  it('shows the wrong-code copy, clears the digits and never posts', async () => {
    const confirm = vi.fn(() =>
      Promise.reject(
        Object.assign(new Error('wrong code'), { code: 'auth/invalid-verification-code' }),
      ),
    );
    setup(pendingSignIn(confirm));

    await firebaseReady();
    await enterCode('123456');

    expect(await screen.findByRole('alert')).toHaveTextContent('驗證碼不對，請再試一次');
    expect(screen.getByLabelText('驗證碼')).toHaveValue('');
    expect(mockVerifyFirebase).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows the disabled-account copy for a server ACCOUNT_DISABLED error', async () => {
    const confirm = vi.fn(() => Promise.resolve('fake-id-token'));
    mockVerifyFirebase.mockRejectedValue(
      Object.assign(new Error('disabled'), { data: { auth: { code: 'ACCOUNT_DISABLED' } } }),
    );
    setup(pendingSignIn(confirm));

    await firebaseReady();
    await enterCode('123456');

    expect(await screen.findByRole('alert')).toHaveTextContent('這個帳號已停用');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('hides the dev-code fill button', async () => {
    setup(pendingSignIn(() => Promise.resolve('fake-id-token')));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '自動填入' })).not.toBeInTheDocument(),
    );
  });

  it('sends a Firebase-mode visitor with no pending attempt back to the phone step', async () => {
    setup(null);

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/onboard-phone', { replace: true }),
    );
  });

  it('ignores a confirm that resolves after unmount', async () => {
    let resolveToken: (token: string) => void = () => undefined;
    const confirm = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve;
        }),
    );
    const { unmount } = setup(pendingSignIn(confirm));

    // Let the provider query settle so only the confirm path is under test.
    await firebaseReady();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await enterCode('123456');
      expect(confirm).toHaveBeenCalledTimes(1);

      unmount();
      await act(async () => {
        resolveToken('fake-id-token');
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockVerifyFirebase).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('stays while sending, shows the sending subtitle and awaits the pending send', async () => {
    const confirm = vi.fn(() => Promise.resolve('fake-id-token'));
    mockVerifyFirebase.mockResolvedValue({ isNew: true });
    let resolvePending: (pending: PendingPhoneSignIn | null) => void = () => undefined;
    const pendingPromise = new Promise<PendingPhoneSignIn | null>((resolve) => {
      resolvePending = resolve;
    });
    setup(null, { sendStatus: 'sending', pendingPromise });

    await firebaseReady();
    expect(screen.getByText(/正在傳送驗證碼到 \+886 912 345 678…/)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboard-phone', { replace: true });

    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } });
    // The 6th digit shows verifying feedback immediately, before submit fires.
    expect(screen.getByRole('status')).toHaveTextContent('驗證中…');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboard-phone', { replace: true });

    await act(() => {
      resolvePending(pendingSignIn(confirm));
      return Promise.resolve();
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboard-creature'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith('123456');
    expect(mockVerifyFirebase).toHaveBeenCalledWith({ idToken: 'fake-id-token' });
  });

  it('shows the background send error and unlocks resend immediately, recovering the client', async () => {
    const nextPending = pendingSignIn(() => Promise.resolve('fake-id-token'));
    const sendCode = vi.fn(() => Promise.resolve(nextPending));
    const loader: PhoneAuthClientLoader = vi.fn(() =>
      Promise.resolve<PhoneAuthClient>({ sendCode, dispose: vi.fn() }),
    );
    setup(null, {
      sendStatus: 'error',
      sendError: '手機號碼格式不對，請再檢查一次',
      loader,
    });

    await firebaseReady();
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboard-phone', { replace: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('手機號碼格式不對，請再檢查一次');
    expect(screen.getByText(/已傳到 \+886 912 345 678，5 分鐘內有效/)).toBeInTheDocument();

    // The countdown seeded by the phone step is still running, but the error
    // state unlocks resend; resend also loads the client when it is missing.
    fireEvent.click(screen.getByRole('button', { name: '重新傳送' }));

    await waitFor(() => expect(loader).toHaveBeenCalledWith(FIREBASE_CONFIG.firebase));
    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(1));
    expect(sendCode).toHaveBeenCalledWith('+886912345678');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('shows verifying feedback the instant the sixth digit is entered', async () => {
    let resolveToken: (token: string) => void = () => undefined;
    const confirm = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve;
        }),
    );
    mockVerifyFirebase.mockResolvedValue({ isNew: true });
    setup(pendingSignIn(confirm));

    await firebaseReady();
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } });
    expect(screen.getByRole('status')).toHaveTextContent('驗證中…');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('驗證中…');

    await act(() => {
      resolveToken('fake-id-token');
      return Promise.resolve();
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboard-creature'));
  });
});
