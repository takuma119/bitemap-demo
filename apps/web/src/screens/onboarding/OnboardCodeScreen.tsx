import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { OtpBoxes } from '../../ui';
import { useTRPC } from '../../lib/trpc';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { formatPhone, normalizeLocalPhone } from './phoneFormat';
import { isParity } from './parity';

const RESEND_SECONDS = 60;

function authError(error: unknown): {
  code?: string;
  attemptsLeft?: number;
} {
  const data = (error as { data?: { auth?: { code?: string; attemptsLeft?: number } } } | null)
    ?.data;
  return data?.auth ?? {};
}

export function OnboardCodeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { phone, setPhone, resendAt } = useOnboarding();
  const parity = isParity();

  const [digits, setDigits] = useState('');
  const [shake, setShake] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(() => {
    if (parity) return 58;
    if (resendAt === null) return RESEND_SECONDS;
    return Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  });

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

  const verify = useMutation(
    trpc.auth.verifyOtp.mutationOptions({
      onSuccess: async (result) => {
        await queryClient.invalidateQueries({ queryKey: trpc.auth.session.queryKey() });
        const session = await queryClient.fetchQuery(trpc.auth.session.queryOptions());
        if (result.isNew === false && session?.onboardingDone === true) {
          void navigate('/');
        } else {
          void navigate('/onboard-creature');
        }
      },
      onError: (error) => {
        const auth = authError(error);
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

  const request = useMutation(
    trpc.auth.requestOtp.mutationOptions({
      onSuccess: (result) => {
        setSeconds(RESEND_SECONDS);
        setMessage(null);
        if (presetPhone !== null) setPhone(presetPhone, result);
      },
      onError: () => setMessage('傳送失敗，請再試一次'),
    }),
  );

  const submit = (code: string) => {
    if (code.length !== 6 || verify.isPending) return;
    setMessage(null);
    verify.mutate({ phone: presetPhone ?? phone, code });
  };

  const resend = () => {
    if (seconds > 0 || presetPhone === null || request.isPending) return;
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
      setDigits(body.code.replace(/\D/g, '').slice(0, 6));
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
          已傳到 +886 {displayPhone}，5 分鐘內有效
        </span>
        <OtpBoxes
          value={digits}
          onChange={setDigits}
          onComplete={submit}
          autoComplete="one-time-code"
          inputId="otp"
          shake={shake}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
          {seconds > 0 ? (
            <span className="faint">重新傳送（{seconds} 秒）</span>
          ) : (
            <button
              type="button"
              style={{ textDecoration: 'underline', fontWeight: 650 }}
              onClick={resend}
            >
              重新傳送
            </button>
          )}
          {import.meta.env.DEV ? (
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
        {message ? (
          <span
            role="alert"
            style={{ color: 'var(--c-coral-text)', fontSize: 13.5, fontWeight: 600 }}
          >
            {message}
          </span>
        ) : null}
      </div>
    </div>
  );
}
