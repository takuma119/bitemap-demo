/** 刪除帳號 (WP1.3): type 刪除 to confirm. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { setSessionState } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Button, Card, Field, Page } from '../../ui';

export function DeleteAccountScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/settings');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const remove = useMutation(
    trpc.me.deleteAccount.mutationOptions({
      onSuccess: async () => {
        await queryClient.cancelQueries();
        queryClient.clear();
        queryClient.setQueryData(trpc.auth.session.queryKey(), null);
        setSessionState(null);
        void navigate('/onboard-phone');
      },
      onError: () => setMessage('刪除失敗，請再試一次'),
    }),
  );

  const confirmed = value === '刪除';

  return (
    <Page title="刪除帳號" hasTab onBack={back}>
      <Card>
        <b>刪除後會消失</b>
        <span className="muted" style={{ fontSize: 14 }}>
          手機號碼、個人資料、好友、飯局、Bites、印章、通知、位置與偏好，都會一起刪掉。
        </span>
      </Card>
      <Card>
        <b>會留下來，但看不到是你</b>
        <span className="muted" style={{ fontSize: 14 }}>
          你送出的訊息、去過的紀錄、你新增的店家與檢舉會保留，但會改成匿名，顯示為「已刪除的使用者」，無法再連回你。
        </span>
      </Card>
      <span className="muted" style={{ fontSize: 14 }}>
        刪除後，同一個手機號碼可以重新註冊成新的帳號。
      </span>

      <label className="lab" htmlFor="del-confirm">
        輸入「刪除」確認
      </label>
      <Field
        id="del-confirm"
        aria-label="輸入「刪除」確認"
        placeholder="刪除"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />

      {message ? (
        <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
          {message}
        </span>
      ) : null}

      <Button
        variant="coral"
        full
        disabled={!confirmed || remove.isPending}
        onClick={() => remove.mutate({ confirm: '刪除' })}
      >
        刪除帳號
      </Button>
    </Page>
  );
}
