/**
 * 印章乾了 (`screens.md` stamp-dry): the counted stamp, its rewards, a 1-tap
 * 一句心得 review (cuisine-aware quick phrases plus free typing, +5 XP) and the
 * 新增照片 hook WP5.8 fills in. The drop animation is skipped under reduced
 * motion.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { COMMENT_MAX_CHARS, type StampsVisitOutput } from '@bitemap/shared';
import type { ChangeEvent, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { playSfx } from '../../lib/audio';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC } from '../../lib/trpc';
import { Bang, Button, Coin, Field, Icon, Modal, Page, Scrim, Tag } from '../../ui';
import { foodIconUrl } from '../../ui';
import { PhotoUploadError, uploadPlacePhoto } from '../places/photoUpload';
import { firstVisitRewardText, stampDryLine, stampRewardText } from './stampCopy';
import { stampQuickChips } from './stampQuickChips';
import './StampDryScreen.css';

export interface StampDryViewProps {
  visit: StampsVisitOutput;
  reducedMotion: boolean;
  onDone: () => void;
  /** WP5.8 wires this to the photo upload; it does nothing here on purpose. */
  onAddPhoto?: () => void;
  /** True while the picked photo is being uploaded. */
  uploading?: boolean;
  /** Submits the 1-liner review; the quick-review section renders when set. */
  onComment?: (text: string) => void;
  /** True while `stamps.comment` is in flight. */
  commentBusy?: boolean;
}

export function StampDryView({
  visit,
  reducedMotion,
  onDone,
  onAddPhoto,
  uploading = false,
  onComment,
  commentBusy = false,
}: StampDryViewProps): ReactNode {
  const reward = stampRewardText(visit.rewards);
  const firstVisit = firstVisitRewardText(visit.rewards);
  const dropClass = reducedMotion ? '' : visit.method === 'auto' ? 'splat' : 'popin';
  // A one-word review, typed by hand or started from a quick phrase.
  const [text, setText] = useState('');
  const chips = stampQuickChips(visit.category);
  const showReview = onComment !== undefined && visit.comment === null;
  return (
    <>
      <Scrim />
      <Modal notab bot animUp className="bm-dry-card">
        <div className={['bm-dry-art', dropClass].filter(Boolean).join(' ')}>
          <img src={foodIconUrl(visit.category)} alt="" width={74} height={74} />
          <span className="bm-dry-check">
            <Icon name="check" />
          </span>
        </div>
        <h2 className="big-t bm-dry-title">
          <Bang>印章乾了！</Bang>
        </h2>
        <p className="muted bm-dry-line">{stampDryLine(visit.method, visit.placeName)}</p>
        {reward === null ? null : (
          <span className="tag butter bm-dry-tag">
            <Coin />
            {reward}
          </span>
        )}
        {firstVisit === null ? null : <Tag variant="butter">{firstVisit}</Tag>}
        {showReview ? (
          <div className="bm-dry-review" data-testid="stamp-dry-review">
            <div className="chips bm-quick-chips">
              {chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className={chip === text ? 'chip on' : 'chip'}
                  data-testid="stamp-dry-chip"
                  onClick={() => setText(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
            <Field
              value={text}
              maxLength={COMMENT_MAX_CHARS}
              placeholder="留一句真實心得（+5 XP）"
              data-testid="stamp-dry-comment-input"
              onChange={(event) => setText(event.target.value)}
            />
            <Button
              variant="line"
              full
              disabled={commentBusy || text.trim().length === 0}
              data-testid="stamp-dry-comment-send"
              onClick={() => onComment(text.trim())}
            >
              送出心得
            </Button>
          </div>
        ) : null}
        <Button variant="coral" full onClick={onDone}>
          好
        </Button>
        <button
          type="button"
          className="bm-dry-add-photo"
          data-testid="stamp-dry-add-photo"
          disabled={uploading}
          onClick={onAddPhoto}
        >
          新增照片
        </button>
      </Modal>
    </>
  );
}

export function StampDryScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const { session } = useSession();
  const signedIn = session?.onboardingDone === true;
  const reduced = useReducedMotion();
  const visitId = new URLSearchParams(location.search).get('visit');
  const queryClient = useQueryClient();
  const [toast, setToast] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visitQuery = useQuery({
    ...trpc.stamps.visit.queryOptions({ visitId: visitId ?? '' }),
    enabled: signedIn && visitId !== null,
    retry: false,
  });
  const visit = visitQuery.data;
  const visitStatus = visit?.status ?? null;
  useEffect(() => {
    if (visitStatus === 'counted') playSfx('celebrate');
  }, [visitId, visitStatus]);

  // The 1-liner review: +5 XP once per stamp (`rules.md` §9).
  const comment = useMutation(
    trpc.stamps.comment.mutationOptions({
      onSuccess: (data) => {
        void queryClient.invalidateQueries({
          queryKey: trpc.stamps.visit.queryKey({ visitId: visitId ?? '' }),
        });
        void queryClient.invalidateQueries({ queryKey: [['me', 'get']] });
        void queryClient.invalidateQueries({ queryKey: [['bites', 'summary']] });
        setToast(`已送出心得 +${data.xp} XP`);
      },
      onError: () => setToast('心得送出失敗，請再試一次'),
    }),
  );

  if (visitId === null) {
    return (
      <Page title="印章乾了" back={false}>
        <p className="muted">找不到這次蓋章。</p>
      </Page>
    );
  }
  if (visit === undefined) {
    return <Page title="印章乾了" back={false} />;
  }
  if (visit.status !== 'counted') {
    return (
      <Page title="印章乾了" back={false}>
        <p className="muted">印章還沒乾。</p>
        <Button variant="line" full onClick={() => void navigate('/')}>
          回地圖
        </Button>
      </Page>
    );
  }

  const openPhotoPicker = () => photoInputRef.current?.click();

  const onPhotoPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Reset so choosing the same file again still fires `change`.
    input.value = '';
    if (file === undefined) return;
    setUploadingPhoto(true);
    try {
      await uploadPlacePhoto(visit.placeId, file);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.places.photos.queryKey() }),
      ]);
      setToast('已新增照片');
    } catch (error) {
      setToast(error instanceof PhotoUploadError ? error.message : '照片上傳失敗，請再試一次');
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <div className="bm-dry-ui" data-visit-id={visit.visitId}>
      <StampDryView
        visit={visit}
        reducedMotion={reduced}
        onDone={() => void navigate('/', { replace: true })}
        onAddPhoto={openPhotoPicker}
        uploading={uploadingPhoto}
        onComment={(text) => comment.mutate({ visitId: visit.visitId, text })}
        commentBusy={comment.isPending}
      />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        data-testid="stamp-dry-photo-input"
        hidden
        onChange={(event) => {
          void onPhotoPicked(event);
        }}
      />
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
