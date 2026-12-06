import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Creature, Field, Icon } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { normalizeLocalPhone } from './phoneFormat';
import { isParity } from './parity';

interface AuthErrorLike {
  data?: { auth?: { code?: string } };
}

function authCode(error: unknown): string | undefined {
  return (error as AuthErrorLike | null)?.data?.auth?.code;
}

export function OnboardPhoneScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const { setPhone } = useOnboarding();
  const parity = isParity();
  const [value, setValue] = useState(parity ? '0912 345 678' : '');
  const [message, setMessage] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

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

  const submit = () => {
    const local = normalizeLocalPhone(value);
    if (local === null) {
      setMessage('手機號碼格式不對，請再檢查一次');
      return;
    }
    setMessage(null);
    setHint(null);
    request.mutate({ phone: local });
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
        {message ? (
          <span style={{ color: 'var(--c-coral-text)', fontSize: 13 }} role="alert">
            {message}
          </span>
        ) : null}
        <button
          className="b coral full"
          type="button"
          onClick={submit}
          disabled={request.isPending}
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
            onClick={() => setHint('這個帳號還沒綁定，請先用手機號碼登入')}
          >
            已綁定 LINE 或 Google？
          </button>
          <span className="muted">
            <Icon name="shield" className="ic-s" /> 僅限 18 歲以上
          </span>
        </div>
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
