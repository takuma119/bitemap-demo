import type { PhoneAuthConfig } from '@bitemap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  PendingPhoneSignIn,
  PhoneAuthClient,
  PhoneAuthClientLoader,
} from '../../auth/phoneAuthClient';
import { PhoneAuthLoaderContext } from '../../auth/phoneAuthClient';
import { OnboardingProvider } from './OnboardingContext';
import { OnboardPhoneScreen } from './OnboardPhoneScreen';

const mockNavigate = vi.fn();
const mockRequestOtp = vi.fn();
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
          queryFn: () => Promise.resolve(mockConfig),
        }),
      },
      requestOtp: {
        mutationOptions: (opts: Record<string, unknown> = {}) => ({
          mutationFn: (input: { phone: string }) => {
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

function pendingSignIn(): PendingPhoneSignIn {
  return { confirm: () => Promise.resolve('fake-id-token') };
}

function fakeClient(sendCode: PhoneAuthClient['sendCode']): PhoneAuthClient {
  return { sendCode, dispose: vi.fn() };
}

function setup(loader: PhoneAuthClientLoader) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PhoneAuthLoaderContext.Provider value={loader}>
        <OnboardingProvider>
          <MemoryRouter initialEntries={['/onboard-phone']}>
            <OnboardPhoneScreen />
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
    mockConfig = { phoneAuthProvider: 'otp', lineEnabled: false, googleEnabled: false };
  });

  it('signs in through Firebase with the E.164 number and never calls requestOtp', async () => {
    mockConfig = FIREBASE_CONFIG;
    const sendCode = vi.fn(() => Promise.resolve(pendingSignIn()));
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    submitPhone('0912 345 678');

    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(1));
    expect(sendCode).toHaveBeenCalledWith('+886912345678');
    expect(mockRequestOtp).not.toHaveBeenCalled();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboard-code'));
  });

  it('ignores a second submit while the first send is in flight', async () => {
    mockConfig = FIREBASE_CONFIG;
    const sendCode = vi.fn(() => Promise.resolve(pendingSignIn()));
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    fireEvent.change(screen.getByLabelText('你的手機號碼'), {
      target: { value: '0912 345 678' },
    });
    const button = screen.getByRole('button', { name: '傳送驗證碼' });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendCode).toHaveBeenCalledTimes(1);
  });

  it('shows the Firebase send error copy and stays on the phone step', async () => {
    mockConfig = FIREBASE_CONFIG;
    const sendCode = vi.fn(() =>
      Promise.reject(Object.assign(new Error('bad phone'), { code: 'auth/invalid-phone-number' })),
    );
    const loader = vi.fn(() => Promise.resolve(fakeClient(sendCode)));
    setup(loader);

    submitPhone('0912 345 678');

    expect(await screen.findByRole('alert')).toHaveTextContent('手機號碼格式不對，請再檢查一次');
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboard-code');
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
});
