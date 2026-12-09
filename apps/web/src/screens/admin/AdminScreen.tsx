/** 管理 (WP6.7): admin-only moderation queue, users, places, and mock status. */
import type { AdminReportGroup, AdminUser } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Modal, Page, RoundButton } from '../../ui';
import {
  MOCK_COUNT_LABELS,
  REPORT_REASON_ZH,
  TARGET_KIND_ZH,
  adminErrorMessage,
  formatRelativeTime,
  sumMoved,
} from './admin-utils';

type AdminTab = 'reports' | 'users' | 'places' | 'mock';

const TABS: ReadonlyArray<{ key: AdminTab; label: string }> = [
  { key: 'reports', label: '檢舉' },
  { key: 'users', label: '使用者' },
  { key: 'places', label: '店家' },
  { key: 'mock', label: '示範資料' },
];

export interface MergePair {
  a: { id: string; name: string };
  b: { id: string; name: string };
}

export function MergeConfirmModal({
  pair,
  busy,
  onMerge,
  onClose,
}: {
  pair: MergePair;
  busy: boolean;
  onMerge: (input: { keepId: string; dropId: string }) => void;
  onClose: () => void;
}) {
  return (
    <Modal bot animUp className="bm-admin-modal">
      <div className="m-hd">
        <RoundButton icon="x" label="關閉" onClick={onClose} />
        <div className="hd-t">保留哪一家？</div>
        <span />
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        另一家會被合併並隱藏，其造訪、收藏與照片都會搬移到保留的店家。
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Button
          variant="ink"
          full
          disabled={busy}
          onClick={() => onMerge({ keepId: pair.a.id, dropId: pair.b.id })}
        >
          保留「{pair.a.name}」
        </Button>
        <Button
          variant="line"
          full
          disabled={busy}
          onClick={() => onMerge({ keepId: pair.b.id, dropId: pair.a.id })}
        >
          保留「{pair.b.name}」
        </Button>
        <Button variant="line" full disabled={busy} onClick={onClose}>
          取消
        </Button>
      </div>
    </Modal>
  );
}

function BanConfirmModal({
  target,
  busy,
  onConfirm,
  onClose,
}: {
  target: { userId: string; label: string; action: 'ban' | 'unban' };
  busy: boolean;
  onConfirm: (reason?: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const isBan = target.action === 'ban';
  return (
    <Modal bot animUp className="bm-admin-modal">
      <div className="m-hd">
        <RoundButton icon="x" label="關閉" onClick={onClose} />
        <div className="hd-t">{isBan ? '確認停權' : '確認解除停權'}</div>
        <span />
      </div>
      <p className="muted" style={{ margin: '0 0 10px' }}>
        {isBan
          ? `確定要停權「${target.label}」？對方的登入狀態會立即失效。`
          : `確定要解除「${target.label}」的停權？`}
      </p>
      {isBan ? (
        <input
          className="inp"
          type="text"
          maxLength={200}
          placeholder="停權原因（選填）"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          style={{ marginBottom: 12, width: '100%' }}
        />
      ) : null}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="line" full disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button
          variant={isBan ? 'coral' : 'leaf'}
          full
          disabled={busy}
          onClick={() => onConfirm(reason.trim() || undefined)}
        >
          {isBan ? '確認停權' : '解除停權'}
        </Button>
      </div>
    </Modal>
  );
}

function ReportsTab({ showToast }: { showToast: (msg: string) => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [banTarget, setBanTarget] = useState<{
    userId: string;
    label: string;
    action: 'ban' | 'unban';
  } | null>(null);

  const queue = useInfiniteQuery(
    trpc.admin.reports.queue.infiniteQueryOptions(
      { limit: 20 },
      {
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
        retry: false,
      },
    ),
  );

  const invalidateQueue = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.admin.reports.queue.infiniteQueryKey() });
  };

  const onError = (err: unknown) => showToast(adminErrorMessage(err));

  const hidePlace = useMutation(
    trpc.admin.places.hide.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已隱藏');
      },
      onError,
    }),
  );
  const restorePlace = useMutation(
    trpc.admin.places.restore.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已恢復');
      },
      onError,
    }),
  );
  const hidePhoto = useMutation(
    trpc.admin.photos.hide.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已隱藏');
      },
      onError,
    }),
  );
  const restorePhoto = useMutation(
    trpc.admin.photos.restore.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已恢復');
      },
      onError,
    }),
  );
  const hideComment = useMutation(
    trpc.admin.comments.hide.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已隱藏');
      },
      onError,
    }),
  );
  const restoreComment = useMutation(
    trpc.admin.comments.restore.mutationOptions({
      onSuccess: () => {
        invalidateQueue();
        showToast('已恢復');
      },
      onError,
    }),
  );
  const banUser = useMutation(
    trpc.admin.users.ban.mutationOptions({
      onSuccess: () => {
        setBanTarget(null);
        invalidateQueue();
        void queryClient.invalidateQueries({ queryKey: trpc.admin.users.list.queryKey() });
        showToast('已停權');
      },
      onError,
    }),
  );
  const unbanUser = useMutation(
    trpc.admin.users.unban.mutationOptions({
      onSuccess: () => {
        setBanTarget(null);
        invalidateQueue();
        void queryClient.invalidateQueries({ queryKey: trpc.admin.users.list.queryKey() });
        showToast('已解除停權');
      },
      onError,
    }),
  );
  const resolveReport = useMutation(
    trpc.admin.reports.resolve.mutationOptions({
      onSuccess: (_data, vars) => {
        invalidateQueue();
        showToast(vars.action === 'actioned' ? '已處理' : '已略過');
      },
      onError,
    }),
  );

  const items: AdminReportGroup[] = queue.data?.pages.flatMap((page) => page.items) ?? [];

  if (queue.isPending) return <span className="muted">載入中…</span>;
  if (queue.isError) return <span className="muted">載入失敗，請再試一次</span>;
  if (items.length === 0) return <span className="muted">目前沒有待處理的檢舉</span>;

  const busy =
    hidePlace.isPending ||
    restorePlace.isPending ||
    hidePhoto.isPending ||
    restorePhoto.isPending ||
    hideComment.isPending ||
    restoreComment.isPending ||
    banUser.isPending ||
    unbanUser.isPending ||
    resolveReport.isPending;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.map((group) => {
        const key = `${group.targetKind}:${group.targetId}`;
        const isHidden = group.state === 'hidden';
        const isBanned = group.state === 'banned';
        return (
          <div className="card" key={key} data-report-target={key}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="tag line">{TARGET_KIND_ZH[group.targetKind]}</span>
              {isHidden ? <span className="tag coral">已隱藏</span> : null}
              {isBanned ? <span className="tag coral">已停權</span> : null}
              <b style={{ wordBreak: 'break-word' }}>{group.label}</b>
            </div>

            {group.targetKind === 'photo' && group.href !== null ? (
              <img
                src={group.href}
                alt="檢舉照片"
                style={{
                  width: 96,
                  height: 96,
                  objectFit: 'cover',
                  borderRadius: 10,
                  marginTop: 6,
                }}
              />
            ) : null}

            {group.targetKind === 'place' ? (
              <div>
                <button
                  className="link"
                  type="button"
                  onClick={() =>
                    void navigate(`/map-place?id=${encodeURIComponent(group.targetId)}`)
                  }
                >
                  查看店家卡片
                </button>
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {group.reasons.map((reason) => (
                <span className="tag" key={reason}>
                  {REPORT_REASON_ZH[reason] ?? reason}
                </span>
              ))}
            </div>

            <small className="muted">
              {group.reporters} 人檢舉 · {formatRelativeTime(group.latestAt)}
            </small>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              {group.targetKind === 'place' ? (
                <Button
                  variant={isHidden ? 'leaf' : 'coral'}
                  sm
                  disabled={busy}
                  onClick={() =>
                    isHidden
                      ? restorePlace.mutate({ placeId: group.targetId })
                      : hidePlace.mutate({ placeId: group.targetId })
                  }
                >
                  {isHidden ? '恢復' : '隱藏'}
                </Button>
              ) : null}

              {group.targetKind === 'photo' ? (
                <Button
                  variant={isHidden ? 'leaf' : 'coral'}
                  sm
                  disabled={busy}
                  onClick={() =>
                    isHidden
                      ? restorePhoto.mutate({ photoId: group.targetId })
                      : hidePhoto.mutate({ photoId: group.targetId })
                  }
                >
                  {isHidden ? '恢復' : '隱藏'}
                </Button>
              ) : null}

              {group.targetKind === 'comment' ? (
                <Button
                  variant={isHidden ? 'leaf' : 'coral'}
                  sm
                  disabled={busy}
                  onClick={() =>
                    isHidden
                      ? restoreComment.mutate({ visitId: group.targetId })
                      : hideComment.mutate({ visitId: group.targetId })
                  }
                >
                  {isHidden ? '恢復' : '隱藏'}
                </Button>
              ) : null}

              {group.targetKind === 'user' ? (
                <Button
                  variant={isBanned ? 'leaf' : 'coral'}
                  sm
                  disabled={busy}
                  onClick={() =>
                    setBanTarget({
                      userId: group.targetId,
                      label: group.label,
                      action: isBanned ? 'unban' : 'ban',
                    })
                  }
                >
                  {isBanned ? '解除停權' : '停權'}
                </Button>
              ) : null}

              <Button
                variant="ink"
                sm
                disabled={busy}
                onClick={() =>
                  resolveReport.mutate({
                    targetKind: group.targetKind,
                    targetId: group.targetId,
                    action: 'actioned',
                  })
                }
              >
                處理完成
              </Button>
              <Button
                variant="line"
                sm
                disabled={busy}
                onClick={() =>
                  resolveReport.mutate({
                    targetKind: group.targetKind,
                    targetId: group.targetId,
                    action: 'dismiss',
                  })
                }
              >
                略過
              </Button>
            </div>
          </div>
        );
      })}

      {queue.hasNextPage ? (
        <Button
          variant="line"
          full
          disabled={queue.isFetchingNextPage}
          onClick={() => void queue.fetchNextPage()}
        >
          {queue.isFetchingNextPage ? '載入中…' : '載入更多'}
        </Button>
      ) : null}

      {banTarget !== null ? (
        <BanConfirmModal
          target={banTarget}
          busy={banUser.isPending || unbanUser.isPending}
          onClose={() => setBanTarget(null)}
          onConfirm={(reason) => {
            if (banTarget.action === 'ban') {
              banUser.mutate({ userId: banTarget.userId, reason });
            } else {
              unbanUser.mutate({ userId: banTarget.userId });
            }
          }}
        />
      ) : null}
    </div>
  );
}

function UsersTab({ showToast }: { showToast: (msg: string) => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'banned'>('all');
  const [confirmUser, setConfirmUser] = useState<{
    userId: string;
    label: string;
    action: 'ban' | 'unban';
  } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQ(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const users = useQuery({
    ...trpc.admin.users.list.queryOptions({
      q: debouncedQ || undefined,
      status: filter === 'banned' ? 'banned' : undefined,
    }),
    retry: false,
  });

  const onError = (err: unknown) => showToast(adminErrorMessage(err));

  const banUser = useMutation(
    trpc.admin.users.ban.mutationOptions({
      onSuccess: () => {
        setConfirmUser(null);
        void queryClient.invalidateQueries({ queryKey: trpc.admin.users.list.queryKey() });
        showToast('已停權');
      },
      onError,
    }),
  );

  const unbanUser = useMutation(
    trpc.admin.users.unban.mutationOptions({
      onSuccess: () => {
        setConfirmUser(null);
        void queryClient.invalidateQueries({ queryKey: trpc.admin.users.list.queryKey() });
        showToast('已解除停權');
      },
      onError,
    }),
  );

  const items: AdminUser[] = users.data?.items ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <input
        className="inp"
        type="search"
        placeholder="搜尋名字或 @handle"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          className={filter === 'all' ? 'pill on' : 'pill'}
          onClick={() => setFilter('all')}
        >
          全部
        </button>
        <button
          type="button"
          className={filter === 'banned' ? 'pill on' : 'pill'}
          onClick={() => setFilter('banned')}
        >
          已停權
        </button>
      </div>

      {users.isPending ? (
        <span className="muted">載入中…</span>
      ) : users.isError ? (
        <span className="muted">載入失敗，請再試一次</span>
      ) : items.length === 0 ? (
        <span className="muted">沒有符合的使用者</span>
      ) : (
        <div className="rows">
          {items.map((u) => {
            const isBanned = u.status === 'banned';
            return (
              <div className="row" key={u.id} data-admin-user={u.id}>
                <span className="tx">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <b>{u.displayName || u.id}</b>
                    {u.isMock ? <span className="tag line">示範</span> : null}
                    {u.role === 'admin' ? <span className="tag sky">管理員</span> : null}
                    {isBanned ? <span className="tag coral">已停權</span> : null}
                  </span>
                  <small>
                    {u.handle ? `@${u.handle}` : '無 handle'} ·{' '}
                    {u.status === 'active' ? '使用中' : u.status === 'banned' ? '已停權' : '已刪除'}
                    {u.openReports > 0 ? ` · ${u.openReports} 件檢舉` : ''}
                  </small>
                </span>
                {u.status !== 'deleted' ? (
                  <Button
                    variant={isBanned ? 'leaf' : 'coral'}
                    sm
                    onClick={() =>
                      setConfirmUser({
                        userId: u.id,
                        label: u.displayName || u.id,
                        action: isBanned ? 'unban' : 'ban',
                      })
                    }
                  >
                    {isBanned ? '解除停權' : '停權'}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {confirmUser !== null ? (
        <BanConfirmModal
          target={confirmUser}
          busy={banUser.isPending || unbanUser.isPending}
          onClose={() => setConfirmUser(null)}
          onConfirm={(reason) => {
            if (confirmUser.action === 'ban') {
              banUser.mutate({ userId: confirmUser.userId, reason });
            } else {
              unbanUser.mutate({ userId: confirmUser.userId });
            }
          }}
        />
      ) : null}
    </div>
  );
}

function PlacesTab({ showToast }: { showToast: (msg: string) => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [mergePair, setMergePair] = useState<MergePair | null>(null);
  const [placeIdInput, setPlaceIdInput] = useState('');

  const duplicates = useQuery({
    ...trpc.admin.places.duplicates.queryOptions(),
    retry: false,
  });

  const onError = (err: unknown) => showToast(adminErrorMessage(err));

  const merge = useMutation(
    trpc.admin.places.merge.mutationOptions({
      onSuccess: (res) => {
        setMergePair(null);
        void queryClient.invalidateQueries({ queryKey: trpc.admin.places.duplicates.queryKey() });
        void queryClient.invalidateQueries({
          queryKey: trpc.admin.reports.queue.infiniteQueryKey(),
        });
        showToast(`已合併，搬移 ${sumMoved(res.moved)} 筆`);
      },
      onError,
    }),
  );

  const hidePlace = useMutation(
    trpc.admin.places.hide.mutationOptions({
      onSuccess: () => showToast('已隱藏'),
      onError,
    }),
  );

  const restorePlace = useMutation(
    trpc.admin.places.restore.mutationOptions({
      onSuccess: () => showToast('已恢復'),
      onError,
    }),
  );

  const groups = duplicates.data ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <b>依店家 ID 操作</b>
        <input
          className="inp"
          type="text"
          placeholder="貼上店家 ID"
          value={placeIdInput}
          onChange={(e) => setPlaceIdInput(e.target.value)}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button
            variant="coral"
            sm
            disabled={!placeIdInput.trim() || hidePlace.isPending}
            onClick={() => hidePlace.mutate({ placeId: placeIdInput.trim() })}
          >
            隱藏
          </Button>
          <Button
            variant="leaf"
            sm
            disabled={!placeIdInput.trim() || restorePlace.isPending}
            onClick={() => restorePlace.mutate({ placeId: placeIdInput.trim() })}
          >
            恢復
          </Button>
        </div>
      </div>

      {duplicates.isPending ? (
        <span className="muted">載入中…</span>
      ) : duplicates.isError ? (
        <span className="muted">載入失敗，請再試一次</span>
      ) : groups.length === 0 ? (
        <span className="muted">目前沒有重複店家檢舉</span>
      ) : (
        groups.map((group) => (
          <div className="card" key={group.placeId} data-duplicate-place={group.placeId}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b>{group.name}</b>
              <span className="tag">{group.reports} 件重複</span>
            </div>
            {group.candidates.length === 0 ? (
              <small className="muted">附近沒有相近的候選店家</small>
            ) : (
              <div className="rows">
                {group.candidates.map((cand) => (
                  <div className="row" key={cand.placeId}>
                    <span className="tx">
                      <b>{cand.name}</b>
                      <small>{cand.distanceM} 公尺</small>
                    </span>
                    <Button
                      variant="ink"
                      sm
                      onClick={() =>
                        setMergePair({
                          a: { id: group.placeId, name: group.name },
                          b: { id: cand.placeId, name: cand.name },
                        })
                      }
                    >
                      合併
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))
      )}

      {mergePair !== null ? (
        <MergeConfirmModal
          pair={mergePair}
          busy={merge.isPending}
          onClose={() => setMergePair(null)}
          onMerge={(input) => merge.mutate(input)}
        />
      ) : null}
    </div>
  );
}

function MockTab() {
  const trpc = useTRPC();
  const status = useQuery({
    ...trpc.admin.mock.status.queryOptions(),
    retry: false,
  });

  if (status.isPending) return <span className="muted">載入中…</span>;
  if (status.isError || status.data === undefined) {
    return <span className="muted">載入失敗，請再試一次</span>;
  }

  const data = status.data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>MOCK_WORLD</span>
          <b>{data.mockWorld ? '開' : '關'}</b>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Driver</span>
          <b>
            {data.driver.mode}（{data.driver.running ? '執行中' : '停止'}）
          </b>
        </div>
      </div>

      <div className="card">
        <b>資料筆數</b>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: '6px 0' }}>項目</th>
              <th style={{ textAlign: 'right', padding: '6px 0' }}>示範</th>
              <th style={{ textAlign: 'right', padding: '6px 0' }}>真實</th>
            </tr>
          </thead>
          <tbody>
            {MOCK_COUNT_LABELS.map(({ key, label }) => (
              <tr key={key} data-count-key={key}>
                <td style={{ padding: '6px 0' }}>{label}</td>
                <td style={{ textAlign: 'right', padding: '6px 0' }} data-count-col="mock">
                  {data.counts[key].mock}
                </td>
                <td style={{ textAlign: 'right', padding: '6px 0' }} data-count-col="real">
                  {data.counts[key].real}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="cap">清除示範資料：伺服器上執行 `pnpm mock:wipe --dry-run`</p>
    </div>
  );
}

function AdminDashboard() {
  const [tab, setTab] = useState<AdminTab>('reports');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      <div
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
        role="tablist"
        aria-label="管理分頁"
      >
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={tab === item.key ? 'pill on' : 'pill'}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'reports' ? <ReportsTab showToast={setToast} /> : null}
      {tab === 'users' ? <UsersTab showToast={setToast} /> : null}
      {tab === 'places' ? <PlacesTab showToast={setToast} /> : null}
      {tab === 'mock' ? <MockTab /> : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

export function AdminScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });

  if (session.isPending) {
    return (
      <Page title="管理" onBack={() => void navigate('/settings')}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  if (session.data?.role !== 'admin') {
    return (
      <Page title="管理" onBack={() => void navigate('/settings')}>
        <span className="muted">沒有權限</span>
      </Page>
    );
  }

  return (
    <Page title="管理" onBack={() => void navigate('/settings')}>
      <AdminDashboard />
    </Page>
  );
}
