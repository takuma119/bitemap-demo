import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { normalizePhone } from '@bitemap/shared';

import { OtpBoxes } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import { setSessionState } from '../../app/useSession';
import {
  firebaseErrorCode,
  firebaseErrorMessage,
  PhoneAuthLoaderContext,
} from '../../auth/phoneAuthClient';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { formatPhone, normalizeLocalPhone } from './phoneFormat';
import { isParity } from './parity';

const RESEND_SECONDS = 60;
const RESEND_WINDOW_MS = 60_000;
const CODE_WINDOW_MS = 5 * 60_000;

function authError(error: unknown): {
  code?: string;
  attemptsLeft?: number;
} {
  const data = (error as { data?: { auth?: { code?: string; attemptsLeft?: number } } } | null)
    ?.data;
  return data?.auth ?? {};
}

/** A tRPC-level code (e.g. the IP limiter's bare 429) and the HTTP status. */
function trpcError(error: unknown): { code?: string; httpStatus?: number } {
  if (error === null || typeof error !== 'object') return {};
  const shape = error as { data?: { code?: unknown }; httpStatus?: unknown };
  return {
    code: typeof shape.data?.code === 'string' ? shape.data.code : undefined,
    httpStatus: typeof shape.httpStatus === 'number' ? shape.httpStatus : undefined,
  };
}

/** Server-side failures of `auth.verifyFirebasePhone`. */
function serverMessage(error: unknown): string {
  switch (authError(error).code) {
    case 'ACCOUNT_DISABLED':
      return '這個帳號已停用';
    case 'INVALID_PHONE':
      return '目前只支援台灣手機號碼';
    default:
      break;
  }
  const { code, httpStatus } = trpcError(error);
  if (code === 'TOO_MANY_REQUESTS' || httpStatus === 429) return '嘗試太多次了，請晚點再試';
  return '登入失敗，請再試一次';
}

export function OnboardCodeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const loadPhoneAuthClient = useContext(PhoneAuthLoaderContext);
  const {
    phone,
    setPhone,
    resendAt,
    phoneAuthClient,
    setPhoneAuthClient,
    pendingSignIn,
    setPendingSignIn,
    sendStatus,
    sendError,
    setSendStatus,
    setSendError,
    setPendingSendPromise,
    awaitPendingSignIn,
  } = useOnboarding();
  const parity = isParity();

  const [digits, setDigits] = useState('');
  const [shake, setShake] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [provider, setProvider] = useState<'unknown' | 'otp' | 'firebase'>('unknown');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const firebaseBusy = useRef(false);
  const mounted = useRef(true);
  const [seconds, setSeconds] = useState(() => {
    if (parity) return 58;
    if (resendAt === null) return RESEND_SECONDS;
    return Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  });

  const firebaseMode = provider === 'firebase';

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Which provider the server is on. A reload in Firebase mode has the config
  // but no pending attempt, so the screen falls back to the phone step.
  useEffect(() => {
    if (parity) return undefined;
    let cancelled = false;
    void queryClient
      .fetchQuery({
        ...trpc.auth.config.queryOptions(),
        staleTime: Number.POSITIVE_INFINITY,
      })
      .then((config) => {
        if (!cancelled) setProvider(config.phoneAuthProvider);
      })
      .catch(() => {
        if (!cancelled) setProvider('otp');
      });
    return () => {
      cancelled = true;
    };
  }, [parity, queryClient, trpc]);

  useEffect(() => {
    if (provider === 'firebase' && pendingSignIn === null && sendStatus === 'idle') {
      void navigate('/onboard-phone', { replace: true });
    }
  }, [provider, pendingSignIn, sendStatus, navigate]);

  useEffect(() => {
    if (parity || seconds <= 0) return undefined;
    const timer = window.setTimeout(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [parity, seconds]);

  useEffect(() => {
    if (!shake) return undefined;
    const timer = window.setTimeout(() => setShake(false), 450);
    return () => window.clearTimeout(timer);
  }, [shake]);

  const presetPhone = normalizeLocalPhone(phone);
  const displayPhone = parity ? '912 345 678' : formatPhone(presetPhone ?? phone);

  const finishSignIn = async (result: { isNew: boolean }) => {
    const session = await queryClient.fetchQuery({
      ...trpc.auth.session.queryOptions(),
      staleTime: 0,
    });
    // `useSession` caches at module scope and `ScreenFrame` guards on it, so
    // push the fresh session in before navigating or the guard bounces back
    // to /onboard-phone with the pre-login value.
    if (session !== null) setSessionState(session);
    if (result.isNew === false && session?.onboardingDone === true) {
      void navigate('/');
    } else {
      void navigate('/onboard-creature');
    }
  };

  const verify = useMutation(
    trpc.auth.verifyOtp.mutationOptions({
      onSuccess: finishSignIn,
      onError: (error) => {
        const auth = authError(error);
        setVerifying(false);
        setShake(true);
        setDigits('');
        setMessage(
          typeof auth.attemptsLeft === 'number'
            ? `驗證碼不對，還可以試 ${auth.attemptsLeft} 次`
            : '驗證碼不對，請再試一次',
        );
      },
    }),
  );

  const verifyFirebase = useMutation(
    trpc.auth.verifyFirebasePhone.mutationOptions({
      onSuccess: finishSignIn,
      onError: (error) => {
        setVerifying(false);
        setMessage(serverMessage(error));
      },
    }),
  );

  const isVerifying = verifying || verify.isPending || verifyFirebase.isPending;

  const request = useMutation(
    trpc.auth.requestOtp.mutationOptions({
      onSuccess: (result) => {
        setSeconds(RESEND_SECONDS);
        setMessage(null);
        setSendError(null);
        setSendStatus('sent');
        if (presetPhone !== null) setPhone(presetPhone, result);
      },
      onError: () => {
        setMessage('傳送失敗，請再試一次');
        setSendError('傳送失敗，請再試一次');
        setSendStatus('error');
      },
    }),
  );

  const confirmFirebase = async (code: string) => {
    if (firebaseBusy.current) return;
    firebaseBusy.current = true;
    setVerifying(true);
    setMessage(null);
    try {
      const pending = pendingSignIn ?? (await awaitPendingSignIn());
      if (pending === null) {
        if (!mounted.current) return;
        setVerifying(false);
        setShake(true);
        setDigits('');
        setMessage(firebaseErrorMessage(undefined, 'confirm'));
        return;
      }
      const idToken = await pending.confirm(code);
      if (!mounted.current) return;
      verifyFirebase.mutate({ idToken });
    } catch (error) {
      if (!mounted.current) return;
      setVerifying(false);
      setShake(true);
      setDigits('');
      setMessage(firebaseErrorMessage(firebaseErrorCode(error), 'confirm'));
    } finally {
      firebaseBusy.current = false;
    }
  };

  const submit = (code: string) => {
    if (code.length !== 6) return;
    setVerifying(true);
    if (firebaseMode) {
      void confirmFirebase(code);
      return;
    }
    if (verify.isPending) return;
    setMessage(null);
    verify.mutate({ phone: presetPhone ?? phone, code });
  };

  const resendFirebase = () => {
    if (presetPhone === null || firebaseBusy.current) return;
    firebaseBusy.current = true;
    setSending(true);
    setSendError(null);
    setSendStatus('sending');
    setMessage(null);
    const now = Date.now();
    void (async () => {
      let client = phoneAuthClient;
      if (client === null) {
        const config = await queryClient.fetchQuery({
          ...trpc.auth.config.queryOptions(),
          staleTime: Number.POSITIVE_INFINITY,
        });
        if (config.phoneAuthProvider !== 'firebase') throw new Error('provider is not firebase');
        client = await loadPhoneAuthClient(config.firebase);
        setPhoneAuthClient(client);
      }
      return client.sendCode(normalizePhone(presetPhone) ?? presetPhone);
    })()
      .then((next) => {
        if (!mounted.current) return;
        setPendingSignIn(next);
        setPendingSendPromise(Promise.resolve(next));
        setSeconds(RESEND_SECONDS);
        setMessage(null);
        setSendError(null);
        setSendStatus('sent');
        setPhone(presetPhone, {
          resendAt: now + RESEND_WINDOW_MS,
          expiresAt: now + CODE_WINDOW_MS,
        });
      })
      .catch((error: unknown) => {
        if (!mounted.current) return;
        const messageText = firebaseErrorMessage(firebaseErrorCode(error), 'send');
        setMessage(messageText);
        setSendError(messageText);
        setSendStatus('error');
      })
      .finally(() => {
        firebaseBusy.current = false;
        if (mounted.current) setSending(false);
      });
  };

  const effectiveSeconds = sendStatus === 'error' ? 0 : seconds;

  const resend = () => {
    if (effectiveSeconds > 0 || presetPhone === null || request.isPending || sending) return;
    setMessage(null);
    setSendError(null);
    setSendStatus('sending');
    if (firebaseMode) {
      resendFirebase();
      return;
    }
    request.mutate({ phone: presetPhone });
  };

  const fillDevCode = async () => {
    if (presetPhone === null) return;
    const response = await fetch(`/api/dev/otp?phone=${encodeURIComponent(presetPhone)}`);
    if (!response.ok) {
      setMessage('目前沒有可用的測試驗證碼');
      return;
    }
    const body = (await response.json()) as { code?: string };
    if (typeof body.code === 'string') {
      setMessage(null);
      const code = body.code.replace(/\D/g, '').slice(0, 6);
      setDigits(code);
      setVerifying(code.length === 6);
    }
  };

  return (
    <div className="pg">
      <OnboardingHeader
        n={2}
        onBack={() => {
          void navigate('/onboard-phone');
        }}
      />
      <div className="pg-sc" style={{ gap: 14 }}>
        <h1 className="big-t" style={{ fontSize: 28, marginTop: 10 }}>
          輸入 6 位數驗證碼
        </h1>
        <span className="muted" style={{ fontSize: 14.5, marginTop: -6 }}>
          {!parity && sendStatus === 'sending'
            ? `正在傳送驗證碼到 +886 ${displayPhone}…`
            : `已傳到 +886 ${displayPhone}，5 分鐘內有效`}
        </span>
        <OtpBoxes
          value={digits}
          onChange={(next) => {
            setDigits(next);
            setVerifying(next.length === 6);
          }}
          onComplete={submit}
          autoComplete="one-time-code"
          inputId="otp"
          shake={shake}
        />
        {isVerifying ? (
          <span role="status" className="muted" style={{ fontSize: 13.5 }}>
            驗證中…
          </span>
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
          {effectiveSeconds > 0 ? (
            <span className="faint">重新傳送（{effectiveSeconds} 秒）</span>
          ) : (
            <button
              type="button"
              style={{ textDecoration: 'underline', fontWeight: 650 }}
              onClick={resend}
            >
              重新傳送
            </button>
          )}
          {import.meta.env.DEV && !firebaseMode ? (
            <button
              type="button"
              style={{ textDecoration: 'underline', fontWeight: 650 }}
              onClick={() => void fillDevCode()}
            >
              自動填入
            </button>
          ) : (
            <span />
          )}
        </div>
        {(message ?? sendError) ? (
          <span
            role="alert"
            style={{ color: 'var(--c-coral-text)', fontSize: 13.5, fontWeight: 600 }}
          >
            {message ?? sendError}
          </span>
        ) : null}
      </div>
    </div>
  );
}
