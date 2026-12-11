import type { PhoneAuthConfig } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  PendingPhoneSignIn,
  PhoneAuthClient,
  PhoneAuthClientLoader,
} from '../../auth/phoneAuthClient';
import { PhoneAuthLoaderContext } from '../../auth/phoneAuthClient';
import { OnboardingProvider, useOnboarding } from './OnboardingContext';
import { OnboardPhoneScreen } from './OnboardPhoneScreen';

const mockNavigate = vi.fn();
const mockRequestOtp = vi.fn();
const mockFetchConfig = vi.fn();
let mockConfig: PhoneAuthConfig = {
  phoneAuthProvider: 'otp',
  lineEnabled: false,
  googleEnabled: false,
};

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
          queryFn: () => {
            mockFetchConfig();
            return Promise.resolve(mockConfig);
          },
        }),
      },
      requestOtp: {
        mutationOptions: (opts: Record<string, unknown> = {}) => ({
          mutationFn: (input: { phone: string }) => {
            const result: unknown = mockRequestOtp(input);
            if (result instanceof Promise) return result;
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

function pendingSignIn(): PendingPhoneSignIn {
  return { confirm: () => Promise.resolve('fake-id-token') };
}

function fakeClient(
  sendCode: PhoneAuthClient['sendCode'],
  warmUp?: PhoneAuthClient['warmUp'],
): PhoneAuthClient {
  return { sendCode, dispose: vi.fn(), ...(warmUp ? { warmUp } : {}) };
}

/** Shows the background-send state the code step would read from context. */
function SendProbe() {
  const { sendStatus, sendError } = useOnboarding();
  return (
    <>
      <div data-testid="send-status">{sendStatus}</div>
      <div data-testid="send-error">{sendError ?? ''}</div>
    </>
  );
}

function setup(loader: PhoneAuthClientLoader, path = '/onboard-phone') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PhoneAuthLoaderContext.Provider value={loader}>
        <OnboardingProvider>
          <MemoryRouter initialEntries={[path]}>
            <OnboardPhoneScreen />
            <SendProbe />
          </MemoryRouter>
        </OnboardingProvider>
      </PhoneAuthLoaderContext.Provider>
    </QueryClientProvider>,
  );
}

function submitPhone(number: string) {
  fireEvent.change(screen.getByLabelText('你的手機號碼'), { target: { value: number } });
  fireEvent.click(screen.getByRole('button', { name: '傳送驗證碼' }));
}

describe('OnboardPhoneScreen', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockRequestOtp.mockReset();
    mockFetchConfig.mockReset();
    mockConfig = { phoneAuthProvider: 'otp', lineEnabled: false, googleEnabled: false };
  });

  it('shows no LINE/Google login buttons even when auth.config enables them', async () => {
    mockConfig = { phoneAuthProvider: 'otp', lineEnabled: true, googleEnabled: true };
    setup(vi.fn());

    // Submit so the config really is fetched (on submit, for the phone
    // provider) while both third-party providers report enabled.
    submitPhone('0912 345 678');
    await waitFor(() => expect(mockRequestOtp).toHaveBeenCalledWith({ phone: '0912345678' }));
    expect(mockFetchConfig).toHaveBeenCalled();

    expect(screen.queryByRole('link', { name: '使用 LINE 登入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '使用 Google 登入' })).not.toBeInTheDocument();
    expect(screen.queryByText('已綁定 LINE 或 Google？')).not.toBeInTheDocument();
    // The phone-only page has no back destination outside parity captures.
    expect(screen.queryByRole('button', { name: '返回' })).not.toBeInTheDocument();
    expect(screen.getByText(/僅限 18 歲以上/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '服務條款' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '隱私權政策' })).toBeInTheDocument();
  });

  it('navigates to the code step immediately, before the Firebase send resolves', async () => {
    mockConfig = FIREBASE_CONFIG;
    let resolveSend: (pending: PendingPhoneSignIn) => void = () => undefined;
    const sendCode = vi.fn(
      () =>
        new Promise<PendingPhoneSignIn>((resolve) => {
          resolveSend = resolve;
        }),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    submitPhone('0912 345 678');

    // Navigation happens synchronously on submit, without waiting for sendCode.
    expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
    expect(screen.getByTestId('send-status')).toHaveTextContent('sending');

    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(1));
    expect(sendCode).toHaveBeenCalledWith('+886912345678');
    expect(mockRequestOtp).not.toHaveBeenCalled();

    await act(() => {
      resolveSend(pendingSignIn());
      return Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('send-status')).toHaveTextContent('sent'));
  });

  it('preloads and warms up the Firebase client on mount', async () => {
    mockConfig = FIREBASE_CONFIG;
    const warmUp = vi.fn();
    const sendCode = vi.fn(() => Promise.resolve(pendingSignIn()));
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode, warmUp)));
    setup(loader);

    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    expect(loader).toHaveBeenCalledWith(FIREBASE_CONFIG.firebase);
    await waitFor(() => expect(warmUp).toHaveBeenCalledTimes(1));
    expect(sendCode).not.toHaveBeenCalled();
  });

  it('stays on the phone step with an error for an invalid phone number', async () => {
    const sendCode = vi.fn(() => Promise.resolve(pendingSignIn()));
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    submitPhone('0912');

    expect(await screen.findByRole('alert')).toHaveTextContent('手機號碼格式不對，請再檢查一次');
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboard-code');
    expect(mockRequestOtp).not.toHaveBeenCalled();
    expect(screen.getByTestId('send-status')).toHaveTextContent('idle');
  });

  it('ignores a second submit while the first send is in flight', async () => {
    mockConfig = FIREBASE_CONFIG;
    let resolveSend: (pending: PendingPhoneSignIn) => void = () => undefined;
    const sendCode = vi.fn(
      () =>
        new Promise<PendingPhoneSignIn>((resolve) => {
          resolveSend = resolve;
        }),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    fireEvent.change(screen.getByLabelText('你的手機號碼'), {
      target: { value: '0912 345 678' },
    });
    const button = screen.getByRole('button', { name: '傳送驗證碼' });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveSend(pendingSignIn());
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(sendCode).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('navigates immediately and records the Firebase send error for the code step', async () => {
    mockConfig = FIREBASE_CONFIG;
    const sendCode = vi.fn(() =>
      Promise.reject(Object.assign(new Error('bad phone'), { code: 'auth/invalid-phone-number' })),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    submitPhone('0912 345 678');

    expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
    await waitFor(() => expect(screen.getByTestId('send-status')).toHaveTextContent('error'));
    expect(screen.getByTestId('send-error')).toHaveTextContent('手機號碼格式不對，請再檢查一次');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the OTP flow untouched and never loads the Firebase client', async () => {
    mockConfig = { phoneAuthProvider: 'otp', lineEnabled: false, googleEnabled: false };
    const loader = vi.fn(() => Promise.resolve(fakeClient(() => Promise.resolve(pendingSignIn()))));
    setup(loader);

    submitPhone('0912 345 678');

    await waitFor(() => expect(mockRequestOtp).toHaveBeenCalledWith({ phone: '0912345678' }));
    expect(loader).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
  });

  it('navigates to the code step immediately, before the OTP send resolves', async () => {
    let resolveOtp: (result: { resendAt: number; expiresAt: number }) => void = () => undefined;
    mockRequestOtp.mockImplementation(
      () =>
        new Promise<{ resendAt: number; expiresAt: number }>((resolve) => {
          resolveOtp = resolve;
        }),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(() => Promise.resolve(pendingSignIn()))));
    setup(loader);

    submitPhone('0912 345 678');

    expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
    expect(screen.getByTestId('send-status')).toHaveTextContent('sending');

    await waitFor(() => expect(mockRequestOtp).toHaveBeenCalledWith({ phone: '0912345678' }));
    await act(() => {
      resolveOtp({ resendAt: 1, expiresAt: 2 });
      return Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('send-status')).toHaveTextContent('sent'));
    expect(loader).not.toHaveBeenCalled();
  });

  it('accepts an arbitrary non-Taiwan phone number in local dev mode', async () => {
    vi.stubEnv('MODE', 'development');
    try {
      const loader = vi.fn(() =>
        Promise.resolve(fakeClient(() => Promise.resolve(pendingSignIn()))),
      );
      setup(loader);

      submitPhone('5551234');

      expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await waitFor(() => expect(mockRequestOtp).toHaveBeenCalledWith({ phone: '5551234' }));
      expect(loader).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('records an OTP background-send failure for the code step', async () => {
    mockRequestOtp.mockRejectedValue(
      Object.assign(new Error('rate limited'), { data: { auth: { code: 'RATE_LIMITED' } } }),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(() => Promise.resolve(pendingSignIn()))));
    setup(loader);

    submitPhone('0912 345 678');

    expect(mockNavigate).toHaveBeenCalledWith('/onboard-code');
    await waitFor(() => expect(screen.getByTestId('send-status')).toHaveTextContent('error'));
    expect(screen.getByTestId('send-error')).toHaveTextContent('今天傳太多次了，請晚點再試');
  });
});
