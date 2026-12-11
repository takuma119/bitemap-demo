/** 安全中心 (WP3.8): go invisible with undo, emergency dials, contacts and safety rows. */
import { GO_INVISIBLE_UNDO_MS, SAFETY_CONTACTS_MAX, type VisibilityMode } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { Button, Icon, Modal, Page, RoundButton } from '../../ui';
import type { IconName } from '../../ui';
import { announceIntentChanged } from '../map/useMyIntent';
import { formatSafetyPhone } from './labels';

export function normalizeSmsPhone(phone: string): string {
  const trimmed = phone.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits === '') return '';
  return hasPlus ? `+${digits}` : digits;
}

export function buildSosMessage(fix?: { lat: number; lng: number } | null): string {
  const base = '【BiteMap 緊急求助】我目前在見面時遇到狀況，請儘快聯絡我！';
  if (fix == null) return base;
  return `${base}\n我的目前位置：https://maps.google.com/?q=${fix.lat.toFixed(6)},${fix.lng.toFixed(6)}`;
}

export function buildSosSmsHref(phones: readonly string[], body: string): string {
  const recipients = phones.map(normalizeSmsPhone).filter((p) => p !== '');
  if (recipients.length === 0) return '';
  return `sms:${recipients.join(',')}?body=${encodeURIComponent(body)}`;
}

const EMERGENCY: ReadonlyArray<{ number: string; title: string; hint: string }> = [
  { number: '110', title: '報案', hint: '有立即危險，先離開現場再撥' },
  { number: '113', title: '保護專線', hint: '家暴、性騷擾與跟蹤騷擾諮詢' },
  { number: '165', title: '反詐騙', hint: '對方要你加 LINE、轉帳或投資' },
];

const RULES: ReadonlyArray<{ icon: IconName; title: string; copy: string }> = [
  { icon: 'home', title: '選擇公開場所', copy: '初次見面以餐廳或人多的場所為主。' },
  { icon: 'msg', title: '保留站內對話', copy: '避免過早提供住址、電話及私人資訊。' },
  { icon: 'cash', title: '留意金錢往來', copy: '拒絕不明轉帳、借款及投資邀請。' },
  { icon: 'users', title: '告知信任的人', copy: '事先分享見面時間與用餐地點。' },
  { icon: 'shield', title: '感到不適就離開', copy: '尊重彼此界線，必要時立即求助。' },
];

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

  const engine = useMapEngine();
  const [helpOpen, setHelpOpen] = useState<'sos' | 'emergency' | 'privacy' | null>(null);
  const [sosText, setSosText] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const openSosModal = () => {
    setSosText(buildSosMessage(engine?.fix ?? null));
    setHelpOpen('sos');
  };
  const [undoMode, setUndoMode] = useState<VisibilityMode | null>(null);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data != null;
  const privacy = useQuery({
    ...trpc.me.privacy.queryOptions(),
    retry: false,
    enabled: signedIn,
  });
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
          onClick={() => setHelpOpen('emergency')}
        />
      }
    >
      <section className="card sf-rules-card">
        <header className="sf-rules-head">
          <span>
            <b>見面安全守則</b>
            <small>與新朋友見面前，請注意以下事項</small>
          </span>
          <span className="sf-rules-badge">
            <Icon name="shield" />
          </span>
        </header>
        <ul className="sf-rules">
          {RULES.map((rule) => (
            <li key={rule.title}>
              <span className="sf-rule-icon">
                <Icon name={rule.icon} />
              </span>
              <span className="sf-rule-copy">
                <b>{rule.title}</b>
                <small>{rule.copy}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card sf-contacts-card">
        <div className="sf-sec">
          <b>安全聯絡人</b>
          <span>
            {items.length}/{SAFETY_CONTACTS_MAX}
          </span>
        </div>
        <p className="sf-section-copy">新增值得信任的朋友，遇到危險時快速取得協助。</p>
        {contacts.isPending ? (
          <div className="sf-contact-empty muted">載入安全聯絡人中…</div>
        ) : items.length === 0 ? (
          <div className="sf-contact-empty">
            <Icon name="user" />
            <span>尚未設定安全聯絡人</span>
            {items.length < SAFETY_CONTACTS_MAX ? (
              <button
                className="sf-add"
                type="button"
                onClick={() => void navigate('/safety-contact')}
              >
                <Icon name="plus" />
                新增安全聯絡人
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {items.map((contact) => (
              <div className="sf-row" key={contact.id}>
                <span className="tile m sf-contact-avatar">{contact.name.slice(0, 1)}</span>
                <span className="tx">
                  <b>{contact.name}</b>
                  <small>{formatSafetyPhone(contact.phone)}</small>
                </span>
                <button
                  className="link"
                  type="button"
                  onClick={() =>
                    void navigate(`/safety-contact?id=${encodeURIComponent(contact.id)}`)
                  }
                >
                  編輯
                </button>
              </div>
            ))}
            {items.length < SAFETY_CONTACTS_MAX ? (
              <button
                className="sf-add"
                type="button"
                onClick={() => void navigate('/safety-contact')}
              >
                <Icon name="plus" />
                新增安全聯絡人
              </button>
            ) : null}
          </>
        )}
        <button className="sf-sos" type="button" onClick={openSosModal}>
          <span className="sf-sos-badge">SOS</span>
          <span>
            <b>緊急求助</b>
            <small>
              {items.length > 0
                ? `傳送求助訊息給 ${items.length} 位緊急聯絡人`
                : '設定緊急聯絡人，遇到狀況一鍵傳訊'}
            </small>
          </span>
          <Icon name="chev" />
        </button>
      </section>

      <section className="sf-manage-section">
        <h2>安全管理</h2>
        <div className="card sf-manage-card">
          <button
            className="sf-manage-row"
            type="button"
            onClick={() => void navigate('/safety/reports')}
            aria-label="查看我的檢舉"
          >
            <span className="sf-manage-icon">
              <Icon name="flag" />
            </span>
            <span>
              <b>我的檢舉</b>
              <small>{openReports} 件處理中</small>
            </span>
            <Icon name="chev" />
          </button>
          <button
            className="sf-manage-row"
            type="button"
            onClick={() => void navigate('/safety/blocks')}
            aria-label={`管理封鎖名單，${blockCount} 人`}
          >
            <span className="sf-manage-icon">
              <Icon name="user" />
            </span>
            <span>
              <b>封鎖名單</b>
              <small>已封鎖 {blockCount} 人</small>
            </span>
            <Icon name="chev" />
          </button>
          <button
            className="sf-manage-row"
            type="button"
            onClick={() => void navigate('/safety/reports')}
            aria-label="檢舉使用者"
          >
            <span className="sf-manage-icon">
              <Icon name="shield" />
            </span>
            <span>
              <b>檢舉使用者</b>
              <small>回報騷擾、不當行為或可疑帳號</small>
            </span>
            <Icon name="chev" />
          </button>
        </div>
      </section>

      <section className="card sf-privacy-card">
        <b>隱私保護</b>
        <div className="sf-privacy-status">
          <i data-mode={privacy.data?.mode ?? 'loading'} />
          <span>
            {privacy.data?.mode === 'hidden'
              ? '目前為隱身狀態'
              : privacy.data?.mode === 'count'
                ? '目前僅顯示附近人數'
                : privacy.data?.mode === 'anon'
                  ? '目前為可見狀態'
                  : '隱私狀態載入中'}
          </span>
        </div>
        <p>立即停止其他使用者公開你的位置及附近探索狀態。</p>
        <div className="sf-privacy-actions">
          <button
            className="b coral sf-hide-button"
            type="button"
            disabled={goInvisible.isPending}
            onClick={() => goInvisible.mutate()}
          >
            <Icon name="eyeOff" />
            {goInvisible.isPending ? '隱身中…' : '立即隱身'}
          </button>
          <button className="sf-help-button" type="button" onClick={() => setHelpOpen('privacy')}>
            <Icon name="shield" />
            操作說明
          </button>
        </div>
      </section>
      <p className="sf-footer-note">SOS 不等同緊急救援服務，遇到立即危險時請聯絡警消。</p>

      {helpOpen !== null ? (
        <Modal bot animUp className="bm-safety-help">
          <div className="m-hd">
            <RoundButton icon="x" label="關閉" onClick={() => setHelpOpen(null)} />
            <div className="hd-t">
              {helpOpen === 'sos'
                ? '緊急求助訊息'
                : helpOpen === 'emergency'
                  ? '緊急電話'
                  : '隱私操作說明'}
            </div>
            <span />
          </div>
          {helpOpen === 'sos' ? (
            items.length === 0 ? (
              <div className="sf-sos-empty">
                <span className="sf-sos-empty-icon" aria-hidden="true">
                  <Icon name="msg" />
                </span>
                <b>尚未設定緊急聯絡人</b>
                <p>請先新增至少一位信任的安全聯絡人，按下 SOS 即可一鍵傳送求助訊息。</p>
                <Button
                  variant="coral"
                  full
                  onClick={() => {
                    setHelpOpen(null);
                    void navigate('/safety-contact');
                  }}
                >
                  <Icon name="plus" />
                  新增緊急聯絡人
                </Button>
              </div>
            ) : (
              <>
                <div className="sf-sos-recipients">
                  {items.map((contact) => (
                    <div className="sf-sos-recipient" key={contact.id}>
                      <span className="tile m sf-contact-avatar">
                        {contact.name.slice(0, 1)}
                      </span>
                      <span className="tx">
                        <b>{contact.name}</b>
                        <small>{formatSafetyPhone(contact.phone)}</small>
                      </span>
                      <a
                        className="sf-sos-send-one"
                        href={buildSosSmsHref([contact.phone], sosText)}
                        onClick={() => setToast(`已開啟簡訊傳送給 ${contact.name}`)}
                      >
                        傳簡訊
                      </a>
                    </div>
                  ))}
                </div>
                <div className="sf-sos-msg-wrap">
                  <div className="sf-sos-msg-head">
                    <label htmlFor="sf-sos-msg">求助訊息內容</label>
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        void navigator.clipboard?.writeText(sosText);
                        setToast('已複製求助訊息');
                      }}
                    >
                      複製訊息
                    </button>
                  </div>
                  <textarea
                    id="sf-sos-msg"
                    className="sf-sos-textarea"
                    rows={3}
                    value={sosText}
                    onChange={(e) => setSosText(e.target.value)}
                  />
                </div>
                <a
                  className="b coral sf-sos-primary-send"
                  href={buildSosSmsHref(
                    items.map((contact) => contact.phone),
                    sosText,
                  )}
                  onClick={() =>
                    setToast(
                      items.length === 1
                        ? `已開啟簡訊通知 ${items[0]!.name}`
                        : `已開啟簡訊通知 ${items.length} 位緊急聯絡人`,
                    )
                  }
                >
                  <Icon name="msg" />
                  {items.length === 1
                    ? `傳送求助訊息給 ${items[0]!.name}`
                    : `一鍵傳送給全部聯絡人（${items.length} 人）`}
                </a>
              </>
            )
          ) : helpOpen === 'emergency' ? (
            <EmergencyRows />
          ) : (
            <div className="sf-help-copy">
              <Icon name="eyeOff" />
              <p>立即隱身會停止精確位置分享與想約飯，並讓其他使用者看不到你。</p>
              <p>完成後可使用提示中的「復原」恢復先前的隱私設定。</p>
            </div>
          )}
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
