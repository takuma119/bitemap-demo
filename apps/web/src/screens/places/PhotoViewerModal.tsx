/**
 * WP5.8: the full-screen photo viewer (§21.5). Reports go through
 * `safety.reports.create` (the server hides a photo on the third distinct
 * reporter), and the uploader/admin may delete through `places.removePhoto`.
 */
import { taipeiDay } from '@bitemap/shared';
import type { PlacePhoto, ReportReason } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Chip, Icon } from '../../ui';

const REPORT_OPTIONS: readonly { key: ReportReason; zh: string }[] = [
  { key: 'inappropriate', zh: '不當內容' },
  { key: 'scam', zh: '廣告或詐騙' },
  { key: 'other', zh: '其他' },
];

/** `M/D` in Taipei, as the place card's comment rows print it. */
function photoDay(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

export interface PhotoViewerModalProps {
  placeId: string;
  initialPhotoId: string;
  onClose: () => void;
  onToast?: (message: string) => void;
}

export function PhotoViewerModal({
  placeId,
  initialPhotoId,
  onClose,
  onToast,
}: PhotoViewerModalProps) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const signedIn = session !== null;
  const listKey = trpc.places.photos.queryKey({ id: placeId });

  const photosQuery = useQuery({
    ...trpc.places.photos.queryOptions({ id: placeId }),
    retry: false,
  });
  const photos = photosQuery.data ?? [];

  const [photoId, setPhotoId] = useState(initialPhotoId);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');

  const index = photos.findIndex((photo) => photo.id === photoId);
  const current = index < 0 ? undefined : photos[index];

  /**
   * After a removal, refetch both the card and the list. If the current photo
   * is gone (this removal, or a report from another device), step to the next
   * one or close when nothing is left.
   */
  const refreshAfterRemoval = async (removedId: string) => {
    const before = queryClient.getQueryData<PlacePhoto[]>(listKey) ?? photos;
    const previousIndex = Math.max(
      before.findIndex((photo) => photo.id === removedId),
      0,
    );
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() }),
      queryClient.invalidateQueries({ queryKey: listKey }),
    ]);
    const next = queryClient.getQueryData<PlacePhoto[]>(listKey) ?? [];
    if (next.length === 0) {
      onClose();
      return;
    }
    if (!next.some((photo) => photo.id === removedId)) {
      const target = next[Math.min(previousIndex, next.length - 1)];
      if (target !== undefined) setPhotoId(target.id);
      setReportOpen(false);
    }
  };

  const report = useMutation(
    trpc.safety.reports.create.mutationOptions({
      onSuccess: async () => {
        setReportOpen(false);
        setReason(null);
        setNote('');
        onToast?.('已送出檢舉');
        await refreshAfterRemoval(photoId);
      },
    }),
  );

  const remove = useMutation(
    trpc.places.removePhoto.mutationOptions({
      onSuccess: async () => {
        onToast?.('已刪除照片');
        await refreshAfterRemoval(photoId);
      },
    }),
  );

  const go = (delta: number) => {
    if (photos.length === 0) return;
    const next = (index + delta + photos.length) % photos.length;
    const target = photos[next];
    if (target !== undefined) setPhotoId(target.id);
    setReportOpen(false);
  };

  const submitReport = () => {
    if (current === undefined || reason === null) return;
    report.mutate({
      targetKind: 'photo',
      targetId: current.id,
      reason,
      note: note.trim() === '' ? undefined : note.trim(),
    });
  };

  if (photosQuery.isPending) {
    return (
      <>
        <div className="scrim" onClick={onClose} />
        <div className="modal bot bm-photo-viewer" role="dialog" aria-label="照片檢視">
          <button type="button" className="rb bm-photo-close" aria-label="關閉" onClick={onClose}>
            <Icon name="x" />
          </button>
          <p className="muted">載入中…</p>
        </div>
      </>
    );
  }

  if (current === undefined) {
    return (
      <>
        <div className="scrim" onClick={onClose} />
        <div className="modal bot bm-photo-viewer" role="dialog" aria-label="照片檢視">
          <button type="button" className="rb bm-photo-close" aria-label="關閉" onClick={onClose}>
            <Icon name="x" />
          </button>
          <p className="muted">找不到照片</p>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal bot bm-photo-viewer" role="dialog" aria-label="照片檢視">
        <button type="button" className="rb bm-photo-close" aria-label="關閉" onClick={onClose}>
          <Icon name="x" />
        </button>
        <div className="bm-photo-frame">
          <img className="bm-photo-main" src={current.url} alt="" />
          {photos.length > 1 ? (
            <>
              <button
                type="button"
                className="bm-photo-nav prev"
                aria-label="上一張"
                onClick={() => go(-1)}
              >
                ‹
              </button>
              <button
                type="button"
                className="bm-photo-nav next"
                aria-label="下一張"
                onClick={() => go(1)}
              >
                ›
              </button>
              <span className="bm-photo-count">{`${index + 1} / ${photos.length}`}</span>
            </>
          ) : null}
        </div>
        <div className="bm-photo-meta">
          <span className="bm-photo-by">{current.uploader.label}</span>
          <span className="muted">{photoDay(current.createdAt)}</span>
        </div>
        <div className="bm-photo-actions">
          {signedIn && !current.mine ? (
            <button
              type="button"
              className="link u"
              data-testid="photo-report-btn"
              onClick={() => {
                setReason(null);
                setNote('');
                setReportOpen(true);
              }}
            >
              檢舉
            </button>
          ) : null}
          {current.canDelete ? (
            <button
              type="button"
              className="link u"
              data-testid="photo-delete-btn"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ photoId: current.id })}
            >
              刪除
            </button>
          ) : null}
        </div>
        {reportOpen ? (
          <div className="bm-photo-report">
            <div className="chips">
              {REPORT_OPTIONS.map((option) => (
                <Chip
                  key={option.key}
                  selected={reason === option.key}
                  onClick={() => setReason(option.key)}
                >
                  {option.zh}
                </Chip>
              ))}
            </div>
            <input
              type="text"
              className="bm-report-note bm-photo-note"
              maxLength={200}
              placeholder="補充說明（選填）"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button
              type="button"
              className="b coral full"
              data-testid="photo-report-submit"
              disabled={reason === null || report.isPending}
              onClick={submitReport}
            >
              送出檢舉
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
