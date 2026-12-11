import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { normalizePhone } from '@bitemap/shared';

import { Creature, Field, Icon } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import {
  firebaseErrorCode,
  firebaseErrorMessage,
  PhoneAuthLoaderContext,
  type PendingPhoneSignIn,
} from '../../auth/phoneAuthClient';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { normalizeLocalPhone } from './phoneFormat';
import { isParity } from './parity';

/** The code step's countdown and validity window, mirrored from the server. */
const RESEND_WINDOW_MS = 60_000;
const CODE_WINDOW_MS = 5 * 60_000;

interface AuthErrorLike {
  data?: { auth?: { code?: string } };
}

function authCode(error: unknown): string | undefined {
  return (error as AuthErrorLike | null)?.data?.auth?.code;
}

/** The copy for a failed OTP send, shared by the phone step's background send. */
function otpSendErrorMessage(error: unknown): string {
  switch (authCode(error)) {
    case 'INVALID_PHONE':
      return '手機號碼格式不對，請再檢查一次';
    case 'RESEND_TOO_SOON':
      return '驗證碼才剛傳過，請等一下再試';
    case 'RATE_LIMITED':
      return '今天傳太多次了，請晚點再試';
    default:
      return '傳送失敗，請再試一次';
  }
}

export function OnboardPhoneScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const loadPhoneAuthClient = useContext(PhoneAuthLoaderContext);
  const {
    phoneAuthClient,
    setPhoneAuthClient,
    setPendingSignIn,
    setPhone,
    setSendStatus,
    setSendError,
    setPendingSendPromise,
  } = useOnboarding();
  const parity = isParity();
  const [value, setValue] = useState(parity ? '0912 345 678' : '');
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const firebaseBusy = useRef(false);

  // Prefetch the provider config on mount and, on Firebase, preload and warm
  // the reCAPTCHA widget while the user is still typing their number.
  useEffect(() => {
    if (parity) return undefined;
    let cancelled = false;
    void queryClient
      .fetchQuery({
        ...trpc.auth.config.queryOptions(),
        staleTime: Number.POSITIVE_INFINITY,
      })
      .then(async (config) => {
        if (cancelled || config.phoneAuthProvider !== 'firebase' || phoneAuthClient !== null) {
          return;
        }
        const client = await loadPhoneAuthClient(config.firebase).catch(() => null);
        if (cancelled || client === null) return;
        setPhoneAuthClient(client);
        client.warmUp?.();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [parity, queryClient, trpc, phoneAuthClient, loadPhoneAuthClient, setPhoneAuthClient]);

  const request = useMutation(trpc.auth.requestOtp.mutationOptions());

  const submit = () => {
    // Local dev (Vite dev server, not Vitest `test`) accepts any non-empty
    // phone number; the server accepts any non-empty code there too. Read at
    // submit time so the mode is the one in effect when the user submits.
    const devAcceptAnyPhone = import.meta.env.DEV && import.meta.env.MODE !== 'test';
    const local =
      normalizeLocalPhone(value) ??
      (devAcceptAnyPhone && value.trim() !== '' ? value.trim() : null);
    if (local === null) {
      setMessage('手機號碼格式不對，請再檢查一次');
      return;
    }
    if (firebaseBusy.current) return;
    firebaseBusy.current = true;
    setSending(true);
    setMessage(null);

    // Navigate before any network call: the code step reports the background
    // send (`sending` → `sent`/`error`) while the user waits for the SMS.
    const now = Date.now();
    setPhone(local, { resendAt: now + RESEND_WINDOW_MS, expiresAt: now + CODE_WINDOW_MS });
    setPendingSignIn(null);
    setSendStatus('sending');
    setSendError(null);
    void navigate('/onboard-code');

    const background = async (): Promise<PendingPhoneSignIn | null> => {
      try {
        const config = await queryClient
          .fetchQuery({
            ...trpc.auth.config.queryOptions(),
            staleTime: Number.POSITIVE_INFINITY,
          })
          .catch(() => null);
        if (config === null) {
          setSendError(firebaseErrorMessage(undefined, 'send'));
          setSendStatus('error');
          return null;
        }
        if (config.phoneAuthProvider === 'otp') {
          try {
            const result = await request.mutateAsync({ phone: local });
            setPhone(local, result);
            setSendStatus('sent');
          } catch (error) {
            setSendError(otpSendErrorMessage(error));
            setSendStatus('error');
          }
          return null;
        }
        let client = phoneAuthClient;
        if (client === null) {
          client = await loadPhoneAuthClient(config.firebase);
          setPhoneAuthClient(client);
        }
        const pending = await client.sendCode(normalizePhone(local) ?? local);
        setPendingSignIn(pending);
        setSendStatus('sent');
        return pending;
      } catch (error) {
        setSendError(firebaseErrorMessage(firebaseErrorCode(error), 'send'));
        setSendStatus('error');
        return null;
      }
    };

    const promise = background();
    setPendingSendPromise(promise);
    void promise
      .catch(() => null)
      .finally(() => {
        firebaseBusy.current = false;
        setSending(false);
      });
  };

  return (
    <div
      className="pg"
      style={{
        background: 'radial-gradient(circle at 50% 22%, var(--c-coral-soft), var(--c-bg) 50%)',
      }}
    >
      {/* Step 1 is the entry point for unsigned visitors (`/` redirects back
          here), so its back button only shows in parity captures. */}
      <OnboardingHeader n={1} showBack={parity} onBack={() => void navigate('/')} />
      <div className="pg-sc" style={{ justifyContent: 'center', gap: 14, paddingBottom: 70 }}>
        <div className="ob-hero">
          <span className="ob-say">餓了嗎？</span>
          <div className="bob">
            <Creature species="pig" size={104} />
          </div>
        </div>
        <h1 className="ob-poster">
          <span>今天吃什麼</span>
          <span>跟誰吃</span>
          <span className="hl">一起決定</span>
        </h1>
        <label className="lab" htmlFor="ob-ph" style={{ marginTop: 8 }}>
          你的手機號碼
        </label>
        <Field
          id="ob-ph"
          prefix="+886"
          inputMode="tel"
          autoComplete="tel-national"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {message ? (
          <span style={{ color: 'var(--c-coral-text)', fontSize: 13 }} role="alert">
            {message}
          </span>
        ) : null}
        <button
          className="b coral full"
          type="button"
          onClick={submit}
          disabled={request.isPending || sending}
        >
          傳送驗證碼
        </button>
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            fontSize: 13.5,
            gap: 8,
          }}
        >
          <span className="muted">
            <Icon name="shield" className="ic-s" /> 僅限 18 歲以上
          </span>
        </div>
      </div>
      {/* D11 consent line, in the unused padding below the v5 row so it does
          not reflow the centred page. */}
      <div
        data-ob-consent
        className="muted"
        style={{
          position: 'absolute',
          left: 16,
          right: 16,
          bottom: 26,
          fontSize: 13,
          textAlign: 'center',
        }}
      >
        繼續即表示同意
        <Link to="/legal/terms" style={{ color: 'inherit', textDecoration: 'underline' }}>
          服務條款
        </Link>
        與
        <Link to="/legal/privacy" style={{ color: 'inherit', textDecoration: 'underline' }}>
          隱私權政策
        </Link>
      </div>
    </div>
  );
}
