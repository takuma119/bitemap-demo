/** 編輯個人資料 (WP1.3): name, handle, gender, LINE ID and school. */
import {
  handle as handleSchema,
  isReservedHandle,
  lineId as lineIdSchema,
  type Gender,
  type ProfileUpdateInput,
} from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { ChipGroup, Field, Icon, Page } from '../../ui';

type GenderChoice = 'private' | Gender;

const GENDER_OPTIONS: Array<{ value: GenderChoice; label: string }> = [
  { value: 'private', label: '不公開' },
  { value: 'female', label: '女' },
  { value: 'male', label: '男' },
  { value: 'other', label: '其他' },
];

interface TrpcErrorLike {
  data?: { code?: string };
}

export function ProfileEditScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });

  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [gender, setGender] = useState<GenderChoice>('private');
  const [lineId, setLineId] = useState('');
  const [handleTaken, setHandleTaken] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current || me.data === undefined) return;
    loaded.current = true;
    setDisplayName(me.data.displayName);
    setHandle(me.data.handle);
    setGender(me.data.gender ?? 'private');
    setLineId(me.data.lineId ?? '');
  }, [me.data]);

  const save = useMutation(
    trpc.me.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
        void navigate('/settings');
      },
      onError: (error) => {
        if ((error as TrpcErrorLike | null)?.data?.code === 'CONFLICT') {
          setHandleTaken(true);
          return;
        }
        setMessage('儲存失敗，請再試一次');
      },
    }),
  );

  if (session.data === null) {
    return (
      <Page title="編輯個人資料" hasTab onBack={() => void navigate('/settings')}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending) {
    return (
      <Page title="編輯個人資料" hasTab onBack={() => void navigate('/settings')}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  if (me.isError || me.data === undefined) {
    return (
      <Page title="編輯個人資料" hasTab onBack={() => void navigate('/settings')}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = me.data;
  const nameError =
    displayName.trim().length >= 1 && displayName.trim().length <= 10
      ? null
      : '名字要 1 到 10 個字';
  const parsedHandle = handleSchema.safeParse(handle);
  const handleError = !parsedHandle.success
    ? 'ID 只能用小寫英文、數字、_ 或 .（3–20 個字）'
    : isReservedHandle(parsedHandle.data)
      ? '這個 ID 不能使用'
      : handleTaken
        ? '這個 ID 已經有人用了'
        : null;
  const trimmedLineId = lineId.trim();
  const lineError =
    trimmedLineId === '' || lineIdSchema.safeParse(trimmedLineId).success
      ? null
      : 'LINE ID 只能是 4–20 個小寫英文、數字、_ . 或 -';

  const submit = () => {
    setMessage(null);
    if (nameError !== null || handleError !== null || lineError !== null) return;

    const input: ProfileUpdateInput = {};
    if (displayName.trim() !== data.displayName) input.displayName = displayName.trim();
    if (parsedHandle.success && parsedHandle.data !== data.handle) {
      input.handle = parsedHandle.data;
    }
    const nextGender = gender === 'private' ? null : gender;
    if (nextGender !== data.gender) input.gender = nextGender;
    const nextLineId = trimmedLineId === '' ? null : trimmedLineId.toLowerCase();
    if (nextLineId !== data.lineId) input.lineId = nextLineId;

    if (Object.keys(input).length === 0) {
      void navigate('/settings');
      return;
    }
    save.mutate(input);
  };

  return (
    <Page
      title="編輯個人資料"
      hasTab
      onBack={() => void navigate('/settings')}
      foot={
        <button
          className="b coral full"
          type="button"
          onClick={submit}
          disabled={
            save.isPending || nameError !== null || handleError !== null || lineError !== null
          }
        >
          儲存
        </button>
      }
    >
      <label className="lab" htmlFor="pe-name">
        名字
      </label>
      <Field
        id="pe-name"
        maxLength={10}
        value={displayName}
        onChange={(event) => setDisplayName(event.target.value)}
      />
      {nameError === null ? null : <ErrorLine>{nameError}</ErrorLine>}

      <label className="lab" htmlFor="pe-handle">
        ID
      </label>
      <Field
        id="pe-handle"
        prefix="@"
        value={handle}
        onChange={(event) => {
          setHandleTaken(false);
          setHandle(event.target.value);
        }}
      />
      {handleError === null ? null : <ErrorLine>{handleError}</ErrorLine>}

      <b style={{ marginTop: 6 }}>性別</b>
      <ChipGroup
        options={GENDER_OPTIONS}
        value={gender}
        onChange={(next) => setGender(next as GenderChoice)}
      />
      <span className="muted" style={{ fontSize: 13 }}>
        只有你看得到，只用在限女生的飯局
      </span>

      <label className="lab" htmlFor="pe-line">
        LINE ID（選填）
      </label>
      <Field id="pe-line" value={lineId} onChange={(event) => setLineId(event.target.value)} />
      {lineError === null ? null : <ErrorLine>{lineError}</ErrorLine>}
      <span className="muted" style={{ fontSize: 13 }}>
        只給一起成局過的人看
      </span>

      <b style={{ marginTop: 6 }}>學校</b>
      {data.school === null || data.school.verified !== true ? (
        <>
          <button className="b line full" type="button" disabled>
            <Icon name="cap" className="ic-s" />
            驗證學校信箱
          </button>
          <span className="muted" style={{ fontSize: 13 }}>
            之後開放
          </span>
        </>
      ) : (
        <div className="field">
          <Icon name="cap" />
          <span style={{ flex: 1 }}>{data.school.name}</span>
          <span className="muted" style={{ fontSize: 13 }}>
            已驗證
          </span>
        </div>
      )}

      {message ? (
        <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
          {message}
        </span>
      ) : null}
    </Page>
  );
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
      {children}
    </span>
  );
}
