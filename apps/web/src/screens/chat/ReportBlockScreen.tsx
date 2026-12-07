/** 檢舉與封鎖 (`screens.md` §3 dm ⋯, §5): a v5 `modal bot` over the chat. */
import { REPORT_NOTE_MAX_CHARS, type ReportReason } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { conversationsKey } from '../../lib/chat-cache';
import { useTRPC } from '../../lib/trpc';
import { Button, Chip, Icon, Modal, Toggle } from '../../ui';

const REASONS: ReadonlyArray<{ value: ReportReason; label: string }> = [
  { value: 'harass', label: '騷擾' },
  { value: 'scam', label: '詐騙' },
  { value: 'inappropriate', label: '不當內容' },
  { value: 'impersonation', label: '冒充他人' },
  { value: 'other', label: '其他' },
];

interface TrpcErrorLike {
  data?: { code?: string };
}

export function ReportBlockScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const userId = params.get('user');
  const ghostId = params.get('ghost');
  const ghostMode = ghostId !== null;
  const name = params.get('name') ?? '對方';
  const conversationId = params.get('conversation');

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled =
    (ghostMode || userId !== null) && session.data != null && session.data.onboardingDone;
  const conversation = useQuery({
    ...trpc.conversations.get.queryOptions({ conversationId: conversationId ?? '' }),
    enabled: enabled && conversationId !== null,
    retry: false,
  });

  const [toast, setToast] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  // The toggle answers immediately; the fetched value fills in until touched.
  const [mutedOverride, setMutedOverride] = useState<boolean | null>(null);
  const muted = mutedOverride ?? conversation.data?.muted ?? null;

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const close = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else if (ghostMode) {
      void navigate('/');
    } else {
      void navigate(
        conversationId === null ? '/meals-home' : `/dm?id=${encodeURIComponent(conversationId)}`,
      );
    }
  };

  const report = useMutation(
    trpc.safety.reports.create.mutationOptions({
      onSuccess: () => {
        setToast('已收到檢舉，我們會盡快處理');
        setReporting(false);
        setReason(null);
        setNote('');
      },
      onError: () => setToast('檢舉失敗，請再試一次'),
    }),
  );

  const block = useMutation(
    trpc.safety.blocks.add.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
        void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
        if (ghostMode) {
          // The blocked stranger must disappear from the map: close the card
          // and refetch the snapshot the ghost layer draws from.
          void queryClient.invalidateQueries({ queryKey: [['presence', 'snapshot']] });
          void queryClient.invalidateQueries({ queryKey: [['requests', 'inbox']] });
          void navigate('/', { replace: true });
          return;
        }
        void navigate('/meals-home', { replace: true, state: { toast: `已封鎖 ${name}` } });
      },
      onError: (error) => {
        if ((error as TrpcErrorLike | null)?.data?.code === 'NOT_FOUND') {
          setToast('找不到使用者');
          return;
        }
        setToast('封鎖失敗，請再試一次');
      },
    }),
  );

  const mute = useMutation(
    trpc.conversations.mute.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: conversationsKey('get') });
        void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
        void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
      },
      onError: () => {
        setMutedOverride(null);
        setToast('儲存失敗，請再試一次');
      },
    }),
  );

  const toggleMute = (next: boolean) => {
    if (conversationId === null) return;
    setMutedOverride(next);
    mute.mutate({ conversationId, on: next });
  };

  const submitReport = () => {
    if (reason === null) return;
    const trimmed = note.trim();
    const extra = trimmed === '' ? {} : { note: trimmed };
    if (ghostId !== null) {
      report.mutate({ targetKind: 'user', ghostId, reason, ...extra });
      return;
    }
    if (userId === null) return;
    report.mutate({ targetKind: 'user', targetId: userId, reason, ...extra });
  };

  return (
    <Modal bot animUp>
      <div className="m-hd">
        <button className="rb" aria-label="關閉" onClick={close}>
          <Icon name="x" />
        </button>
        <div className="hd-t">檢舉與封鎖</div>
        <span />
      </div>
      {reporting ? (
        <div className="bm-dm-report">
          <span className="lab">原因</span>
          <div className="chips">
            {REASONS.map((entry) => (
              <Chip
                key={entry.value}
                sm
                selected={reason === entry.value}
                onClick={() => setReason(entry.value)}
              >
                {entry.label}
              </Chip>
            ))}
          </div>
          <label className="bm-dm-report-note">
            <textarea
              value={note}
              maxLength={REPORT_NOTE_MAX_CHARS}
              rows={3}
              placeholder="補充說明（選填）"
              onChange={(event) => setNote(event.target.value)}
            />
            <small className="faint">
              {note.length}/{REPORT_NOTE_MAX_CHARS}
            </small>
          </label>
          <div className="b2">
            <Button variant="coral" onClick={submitReport} disabled={reason === null}>
              送出檢舉
            </Button>
            <Button variant="line" onClick={() => setReporting(false)}>
              取消
            </Button>
          </div>
        </div>
      ) : confirming ? (
        <div className="card bm-block-confirm">
          <p>封鎖 {name}？對方不會收到通知，你們之後看不到彼此。</p>
          <div className="b2">
            <Button
              variant="coral"
              onClick={() =>
                block.mutate(ghostId !== null ? { ghostId } : { userId: userId ?? '' })
              }
            >
              封鎖
            </Button>
            <Button variant="line" onClick={() => setConfirming(false)}>
              取消
            </Button>
          </div>
        </div>
      ) : (
        <div className="rows">
          <button type="button" className="row" onClick={() => setReporting(true)}>
            <span className="tx">
              <b>檢舉</b>
              <small>告訴我們這個人怎麼了</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
          <button type="button" className="row" onClick={() => setConfirming(true)}>
            <span className="tx">
              <b>封鎖 {name}</b>
              <small>你們之後看不到彼此</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
          {ghostId === null ? (
            <div className="row">
              <span className="tx">
                <b>靜音通知</b>
                <small>{muted === true ? '已靜音' : '開啟通知'}</small>
              </span>
              <Toggle
                checked={muted ?? false}
                label="靜音通知"
                disabled={conversationId === null || conversation.data === undefined}
                onChange={toggleMute}
              />
            </div>
          ) : null}
        </div>
      )}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Modal>
  );
}
