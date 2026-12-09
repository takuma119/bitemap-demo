/** 安全中心 (WP3.8): go invisible with undo, emergency dials, contacts and safety rows. */
import { GO_INVISIBLE_UNDO_MS, SAFETY_CONTACTS_MAX, type VisibilityMode } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Button, Icon, Modal, Page, RoundButton } from '../../ui';
import { announceIntentChanged } from '../map/useMyIntent';
import { formatSafetyPhone } from './labels';

const EMERGENCY: ReadonlyArray<{ number: string; title: string; hint: string }> = [
  { number: '110', title: '報案', hint: '有立即危險，先離開現場再撥' },
  { number: '113', title: '保護專線', hint: '家暴、性騷擾與跟蹤騷擾諮詢' },
  { number: '165', title: '反詐騙', hint: '對方要你加 LINE、轉帳或投資' },
];

const RULES = ['第一次見面約在店裡', '對話留在 BiteMap，別急著加 LINE 或談錢', '被拒絕就停'];

function EmergencyRows() {
  return (
    <>
      {EMERGENCY.map((row) => (
        <a key={row.number} className="sf-emg" href={`tel:${row.number}`}>
          <span className="sf-num">{row.number}</span>
          <span className="sf-tx">
            <b>{row.title}</b>
            <small>{row.hint}</small>
          </span>
          <span className="link">撥打</span>
        </a>
      ))}
    </>
  );
}

export function SafetyScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/me');

  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [undoMode, setUndoMode] = useState<VisibilityMode | null>(null);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data != null;
  const contacts = useQuery({
    ...trpc.safety.contacts.list.queryOptions(),
    retry: false,
    enabled: signedIn,
  });
  const reports = useQuery({
    ...trpc.safety.reports.list.queryOptions(),
    retry: false,
    enabled: signedIn,
  });
  const blocks = useQuery({
    ...trpc.safety.blocks.list.queryOptions(),
    retry: false,
    enabled: signedIn,
  });

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(
      () => {
        setToast(null);
        setUndoMode(null);
      },
      undoMode === null ? 2_500 : GO_INVISIBLE_UNDO_MS,
    );
    return () => window.clearTimeout(timer);
  }, [toast, undoMode]);

  const refreshSafetyState = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.me.privacy.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.intents.mine.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.precise.active.queryKey() });
    // The map pill and 附近 N 人 read the snapshot.
    void queryClient.invalidateQueries({ queryKey: [['presence', 'snapshot']] });
    announceIntentChanged();
  };

  const goInvisible = useMutation(
    trpc.safety.goInvisible.mutationOptions({
      onSuccess: (data) => {
        refreshSafetyState();
        setToast('已隱身，精確分享和想約飯都停了');
        setUndoMode(data.previousMode);
      },
      onError: (error) => setToast(error.message || '設定失敗，請再試一次'),
    }),
  );

  const undo = useMutation(
    trpc.me.setVisibility.mutationOptions({
      onSuccess: () => {
        refreshSafetyState();
        setToast(null);
        setUndoMode(null);
      },
      onError: () => setToast('復原失敗，請再試一次'),
    }),
  );

  const restoreMode = () => {
    if (undoMode === null) return;
    undo.mutate({ mode: undoMode });
  };

  const items = contacts.data?.items ?? [];
  const openReports = reports.data?.items.filter((item) => item.status === 'open').length ?? 0;
  const blockCount = blocks.data?.items.length ?? 0;

  if (session.data === null) {
    return (
      <Page title="安全中心" hasTab onBack={back}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  return (
    <Page
      title="安全中心"
      hasTab
      onBack={back}
      right={
        <RoundButton
          icon="shield"
          label="求助"
          style={{ color: 'var(--c-leaf)' }}
          onClick={() => setHelpOpen(true)}
        />
      }
    >
      <button
        className="b coral full"
        type="button"
        style={{ height: 54, fontSize: 17 }}
        disabled={goInvisible.isPending}
        onClick={() => goInvisible.mutate()}
      >
        <Icon name="eyeOff" />
        立刻隱身
      </button>
      <p className="cap" style={{ marginTop: -4 }}>
        一鍵讓所有人看不到你，並停止精確分享和想約飯。
      </p>

      <div className="sf-g">
        <span className="lab">緊急電話</span>
        <EmergencyRows />
      </div>

      <div className="card">
        <div className="sf-sec">
          <b>安全聯絡人</b>
          <span>
            {items.length}/{SAFETY_CONTACTS_MAX}
          </span>
        </div>
        {items.map((contact) => (
          <div className="sf-row" key={contact.id}>
            <span
              className="tile m"
              style={{ background: 'var(--c-sky-soft)', color: 'var(--c-sky)' }}
            >
              {contact.name.slice(0, 1)}
            </span>
            <span className="tx">
              <b>{contact.name}</b>
              <small>{formatSafetyPhone(contact.phone)}</small>
            </span>
            <button
              className="link"
              type="button"
              onClick={() => void navigate(`/safety-contact?id=${encodeURIComponent(contact.id)}`)}
            >
              編輯
            </button>
          </div>
        ))}
        {items.length < SAFETY_CONTACTS_MAX ? (
          <button className="sf-add" type="button" onClick={() => void navigate('/safety-contact')}>
            <Icon name="plus" />
            新增安全聯絡人
          </button>
        ) : null}
      </div>

      <div className="card" style={{ paddingBlock: 4 }}>
        <div className="sf-row">
          <span className="tx">
            <b>我的檢舉</b>
            <small>{openReports} 件處理中 · 24 小時內回覆</small>
          </span>
          <button className="link" type="button" onClick={() => void navigate('/safety/reports')}>
            查看
          </button>
        </div>
        <div className="sf-row">
          <span className="tx">
            <b>封鎖名單</b>
            <small>{blockCount} 人 · 對方不會知道</small>
          </span>
          <button className="link" type="button" onClick={() => void navigate('/safety/blocks')}>
            管理
          </button>
        </div>
        <div className="sf-row">
          <span className="tx">
            <b>檢舉</b>
            <small>從對話或個人頁的 ⋯ 檢舉，也可以從這裡開始</small>
          </span>
          <button className="link" type="button" onClick={() => void navigate('/safety/reports')}>
            檢舉
          </button>
        </div>
      </div>

      <div className="card">
        <div className="sf-sec">
          <b>見面守則</b>
          <span>安全小提醒</span>
        </div>
        <ol className="sf-rules">
          {RULES.map((rule, index) => (
            <li key={rule}>
              <span>{index + 1}</span>
              {rule}
            </li>
          ))}
        </ol>
      </div>

      <p className="cap">BiteMap 不保存你的位置紀錄。需要協助時，安全中心永遠在這裡。</p>

      {helpOpen ? (
        <Modal bot animUp className="bm-safety-help">
          <div className="m-hd">
            <RoundButton icon="x" label="關閉" onClick={() => setHelpOpen(false)} />
            <div className="hd-t">緊急電話</div>
            <span />
          </div>
          <EmergencyRows />
        </Modal>
      ) : null}

      {toast === null ? null : (
        <div className={undoMode === null ? 'bm-toast' : 'bm-toast bm-undo-toast'} role="status">
          {toast}
          {undoMode === null ? null : (
            <Button variant="leaf" sm onClick={restoreMode} disabled={undo.isPending}>
              復原
            </Button>
          )}
        </div>
      )}
    </Page>
  );
}
