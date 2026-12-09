import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { normalizePhone } from '@bitemap/shared';

import { Creature, Field, Icon } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import {
  firebaseErrorCode,
  firebaseErrorMessage,
  PhoneAuthLoaderContext,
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

/** OAuth sign-in failures come back as `?oauthError=<code>` from the server. */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  not_linked: '這個帳號還沒綁定 BiteMap，請先用手機號碼登入後到設定連結',
  account_disabled: '這個帳號目前無法使用',
  cancelled: '已取消登入',
};

function oauthErrorMessage(code: string | null): string | null {
  if (code === null) return null;
  return OAUTH_ERROR_MESSAGES[code] ?? '第三方登入失敗，請再試一次';
}

export function OnboardPhoneScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const loadPhoneAuthClient = useContext(PhoneAuthLoaderContext);
  const { phoneAuthClient, setPhoneAuthClient, setPendingSignIn, setPhone } = useOnboarding();
  const parity = isParity();
  const [value, setValue] = useState(parity ? '0912 345 678' : '');
  const [message, setMessage] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const firebaseBusy = useRef(false);
  const [searchParams] = useSearchParams();

  // Which provider this deployment uses is fixed per page load; fetch it once.
  // Subscribing (rather than only prefetching for submit) lets the OAuth
  // buttons appear as soon as the config lands.
  const config = useQuery({
    ...trpc.auth.config.queryOptions(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const lineEnabled = config.data?.lineEnabled === true;
  const googleEnabled = config.data?.googleEnabled === true;
  const providersEnabled = !parity && (lineEnabled || googleEnabled);
  const errorMessage = oauthErrorMessage(searchParams.get('oauthError'));
  const alert = message ?? errorMessage;

  const request = useMutation(
    trpc.auth.requestOtp.mutationOptions({
      onSuccess: (result, variables) => {
        const local = normalizeLocalPhone(variables.phone) ?? variables.phone;
        setPhone(local, result);
        void navigate('/onboard-code');
      },
      onError: (error) => {
        switch (authCode(error)) {
          case 'INVALID_PHONE':
            setMessage('手機號碼格式不對，請再檢查一次');
            break;
          case 'RESEND_TOO_SOON':
            setMessage('驗證碼才剛傳過，請等一下再試');
            break;
          case 'RATE_LIMITED':
            setMessage('今天傳太多次了，請晚點再試');
            break;
          default:
            setMessage('傳送失敗，請再試一次');
        }
      },
    }),
  );

  const submit = async () => {
    const local = normalizeLocalPhone(value);
    if (local === null) {
      setMessage('手機號碼格式不對，請再檢查一次');
      return;
    }
    if (firebaseBusy.current) return;
    setMessage(null);
    setHint(null);

    const config = await queryClient
      .fetchQuery({
        ...trpc.auth.config.queryOptions(),
        staleTime: Number.POSITIVE_INFINITY,
      })
      .catch(() => null);
    if (config === null) {
      setMessage(firebaseErrorMessage(undefined, 'send'));
      return;
    }
    if (config.phoneAuthProvider === 'otp') {
      request.mutate({ phone: local });
      return;
    }

    // The provider check above runs before the config await; re-check after it.
    if (firebaseBusy.current) return;
    firebaseBusy.current = true;
    setSending(true);
    try {
      let client = phoneAuthClient;
      if (client === null) {
        client = await loadPhoneAuthClient(config.firebase);
        setPhoneAuthClient(client);
      }
      const pending = await client.sendCode(normalizePhone(local) ?? local);
      setPendingSignIn(pending);
      const now = Date.now();
      setPhone(local, { resendAt: now + RESEND_WINDOW_MS, expiresAt: now + CODE_WINDOW_MS });
      void navigate('/onboard-code');
    } catch (error) {
      setMessage(firebaseErrorMessage(firebaseErrorCode(error), 'send'));
    } finally {
      firebaseBusy.current = false;
      setSending(false);
    }
  };

  return (
    <div
      className="pg"
      style={{
        background: 'radial-gradient(circle at 50% 22%, var(--c-coral-soft), var(--c-bg) 50%)',
      }}
    >
      <OnboardingHeader n={1} onBack={() => void navigate('/')} />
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
        {alert ? (
          <span style={{ color: 'var(--c-coral-text)', fontSize: 13 }} role="alert">
            {alert}
          </span>
        ) : null}
        <button
          className="b coral full"
          type="button"
          onClick={() => void submit()}
          disabled={request.isPending || sending}
        >
          傳送驗證碼
        </button>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 13.5,
            gap: 8,
          }}
        >
          <button
            type="button"
            style={{ textDecoration: 'underline', fontWeight: 600 }}
            onClick={() =>
              setHint(
                providersEnabled
                  ? '僅限已在設定中綁定的帳號使用'
                  : '這個帳號還沒綁定，請先用手機號碼登入',
              )
            }
          >
            已綁定 LINE 或 Google？
          </button>
          <span className="muted">
            <Icon name="shield" className="ic-s" /> 僅限 18 歲以上
          </span>
        </div>
        {providersEnabled ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lineEnabled ? (
              <a className="b line full" href="/api/auth/line/start?mode=login">
                使用 LINE 登入
              </a>
            ) : null}
            {googleEnabled ? (
              <a className="b line full" href="/api/auth/google/start?mode=login">
                使用 Google 登入
              </a>
            ) : null}
          </div>
        ) : null}
        {hint ? (
          <span className="muted" role="status" style={{ fontSize: 13 }}>
            {hint}
          </span>
        ) : null}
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
