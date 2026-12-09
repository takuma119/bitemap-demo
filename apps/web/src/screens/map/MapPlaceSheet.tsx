/** 店家卡片 (WP2.4, crowd tags and 大家說 in WP2.7). */
import { CROWD_TAGS, CROWD_TAG_MIN_VOTES, taipeiDay } from '@bitemap/shared';
import type { CrowdTag, PlaceComment, PlaceDetail, ReportKind } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { isParity } from '../onboarding/parity';
import { Chip, Creature, Icon, Skeleton, foodIconUrl } from '../../ui';
import { PhotoViewerModal } from '../places/PhotoViewerModal';
import { PhotoUploadError, uploadPlacePhoto } from '../places/photoUpload';
import { browseOrigin, formatRatingCount } from './browse';

const REPORT_OPTIONS: readonly { key: ReportKind; zh: string }[] = [
  { key: 'hours_wrong', zh: '時間不對' },
  { key: 'closed', zh: '已歇業' },
  { key: 'wrong_location', zh: '位置不對' },
  { key: 'other', zh: '其他' },
];

function statusLine(place: PlaceDetail) {
  if (place.open === null) return <span className="muted">營業時間未知</span>;
  if (place.open) {
    return (
      <span className="muted">
        <i className="dot" /> <span className="open-t">營業中</span>
        {` · 到 ${place.closesAt ?? ''}`}
      </span>
    );
  }
  return (
    <span className="muted">
      {`休息中${place.opensNext === null ? '' : ` · ${place.opensNext} 開門`}`}
    </span>
  );
}

function ratingLine(place: PlaceDetail): string | null {
  const parts: string[] = [];
  if (place.rating !== null) {
    const count =
      place.ratingCount !== null && place.ratingCount > 0
        ? `（${formatRatingCount(place.ratingCount)}）`
        : '';
    parts.push(`★${place.rating}${count}`);
  }
  if (place.friendsVisited > 0) parts.push(`朋友去過 ${place.friendsVisited}`);
  return parts.length === 0 ? null : parts.join(' · ');
}

function hoursText(place: PlaceDetail): string {
  if (place.hoursCheckedDaysAgo === null) return '營業時間未確認';
  if (place.hoursCheckedDaysAgo === 0) return '營業時間 · 今天確認';
  return `營業時間 · ${place.hoursCheckedDaysAgo} 天前確認`;
}

function PlacePhotos({
  place,
  onOpenPhoto,
}: {
  place: PlaceDetail;
  onOpenPhoto: (photoId: string) => void;
}) {
  if (place.photos.length > 0) {
    return (
      <div className="pl-ph">
        {place.photos.map((photo) => (
          <button
            key={photo.id}
            type="button"
            className="pl-photo"
            data-testid="place-photo-tile"
            data-photo-id={photo.id}
            aria-label="檢視照片"
            onClick={() => onOpenPhoto(photo.id)}
          >
            <img className="bm-photo-img" src={photo.url} alt="" />
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="pl-ph">
      <div
        className="pl-photo"
        style={{ background: 'linear-gradient(150deg,var(--c-inset) 30%,var(--t-ramen))' }}
      >
        <img
          className="fi"
          src={foodIconUrl(place.category)}
          alt=""
          draggable={false}
          style={{ width: 40, height: 40 }}
        />
        <span>招牌</span>
      </div>
      <div
        className="pl-photo"
        style={{ background: 'linear-gradient(150deg,var(--c-inset) 30%,#F5D6C8)' }}
      >
        <span style={{ color: 'var(--c-coral-hi)' }}>
          <Icon name="pin" className="ic-l" />
        </span>
        <span>店門口</span>
      </div>
      <div
        className="pl-photo"
        style={{ background: 'linear-gradient(150deg,var(--c-inset) 30%,#D5EAD9)' }}
      >
        <span style={{ color: 'var(--c-leaf)' }}>
          <Icon name="walk" className="ic-l" />
        </span>
        <span>走 {place.walkMin} 分</span>
      </div>
    </div>
  );
}

/** `M/D` in Taipei, as the comment rows print it. */
function commentDay(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

function CommentRow({ comment, size = 34 }: { comment: PlaceComment; size?: number }) {
  return (
    <div className="bm-comment-row">
      <Creature
        species={comment.species}
        colour={comment.colour}
        hat={comment.hat}
        acc={comment.acc}
        frame="visual"
        size={size}
      />
      <div className="bm-comment-tx">
        <span className="bm-comment-by">
          {comment.name}
          <span className="muted">{commentDay(comment.at)}</span>
        </span>
        <p>{comment.text}</p>
      </div>
    </div>
  );
}

const CROWD_TAG_ZH = new Map(CROWD_TAGS.map((tag) => [tag.key, tag.zh]));

export function MapPlaceSheet() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const goBack = useBack('/');
  const queryClient = useQueryClient();
  const location = useLocation();
  const engine = useMapEngine();
  const { session } = useSession();
  const signedIn = session !== null;
  const id = new URLSearchParams(location.search).get('id');
  const origin = browseOrigin(engine);
  const detailInput = { id: id ?? '', ...origin };

  const detail = useQuery({
    ...trpc.places.get.queryOptions(detailInput),
    enabled: id !== null && id.length > 0,
    retry: false,
  });

  const [favourite, setFavourite] = useState<boolean | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportKind, setReportKind] = useState<ReportKind | null>(null);
  const [note, setNote] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [viewerPhotoId, setViewerPhotoId] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const favorite = useMutation(
    trpc.places.favorite.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() });
      },
      onError: () => setFavourite(null),
    }),
  );
  const report = useMutation(trpc.places.report.mutationOptions());
  const confirm = useMutation(trpc.places.confirmHours.mutationOptions());

  const detailKey = trpc.places.get.queryKey(detailInput);
  const vote = useMutation(
    trpc.places.vote.mutationOptions({
      onMutate: async ({ tagKey, on }) => {
        await queryClient.cancelQueries({ queryKey: detailKey });
        const previous = queryClient.getQueryData<PlaceDetail>(detailKey);
        if (previous !== undefined) {
          queryClient.setQueryData<PlaceDetail>(detailKey, {
            ...previous,
            tags: previous.tags.map((tag) =>
              tag.key === tagKey
                ? {
                    ...tag,
                    mine: on,
                    votes: Math.max(0, tag.votes + (on ? 1 : -1)),
                    shown: tag.votes + (on ? 1 : -1) >= CROWD_TAG_MIN_VOTES,
                  }
                : tag,
            ),
          });
        }
        return { previous };
      },
      onError: (_error, _input, context) => {
        if (context?.previous !== undefined) {
          queryClient.setQueryData<PlaceDetail>(detailKey, context.previous);
        }
        setToast('投票失敗，請再試一次');
      },
      onSuccess: (data) => {
        const current = queryClient.getQueryData<PlaceDetail>(detailKey);
        if (current !== undefined) {
          queryClient.setQueryData<PlaceDetail>(detailKey, { ...current, tags: data.tags });
        }
      },
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() });
      },
    }),
  );

  const isFavourite = favourite ?? detail.data?.favourite ?? false;

  // Select the label on the map; clear it when leaving the screen. The engine
  // object is re-created whenever the selection changes, so keep the latest
  // callback in a ref instead of making it an effect dependency (that would
  // select → re-render → select forever).
  const selectPlaceRef = useRef(engine?.selectPlace);
  useEffect(() => {
    selectPlaceRef.current = engine?.selectPlace;
  });
  useEffect(() => {
    if (id === null) return undefined;
    selectPlaceRef.current?.(id);
    return () => selectPlaceRef.current?.(null);
  }, [id]);

  // When the place sits outside the current viewport, bring it into view.
  useEffect(() => {
    const map = engine?.map ?? null;
    const place = detail.data;
    if (map === null || place === undefined) return;
    const bounds = map.getBounds();
    if (bounds.contains([place.lng, place.lat])) return;
    engine?.flyTo(place.lat, place.lng);
  }, [detail.data, engine]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!reportOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setReportOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reportOpen]);

  const close = () => {
    engine?.selectPlace(null);
    goBack();
  };

  const openReport = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    setReportKind(null);
    setNote('');
    setReportOpen(true);
  };

  const confirmHours = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    if (id === null) return;
    confirm.mutate(
      { id },
      {
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() });
          setToast('謝謝確認');
        },
        onError: () => setToast('確認失敗，請再試一次'),
      },
    );
  };

  const openEdit = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    if (id === null) return;
    void navigate(`/place-edit?id=${encodeURIComponent(id)}`);
  };

  const toggleTag = (tagKey: CrowdTag, on: boolean) => {
    if (id === null) return;
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    vote.mutate({ id, tagKey, on });
  };

  const toggleFavourite = () => {
    if (id === null) return;
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    const next = !isFavourite;
    setFavourite(next);
    favorite.mutate({ id, on: next });
  };

  const sharePlace = (place: PlaceDetail) => {
    if (id === null) return;
    const url = `${window.location.origin}/map-place?id=${encodeURIComponent(id)}`;
    if (typeof navigator.share === 'function') {
      void navigator.share({ title: place.name, url }).catch(() => undefined);
      return;
    }
    window.open(
      `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}`,
      '_blank',
      'noopener',
    );
  };

  const openPhotoPicker = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    photoInputRef.current?.click();
  };

  const onPhotoPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Reset so choosing the same file again still fires `change`.
    input.value = '';
    if (file === undefined || id === null) return;
    setUploadingPhoto(true);
    try {
      await uploadPlacePhoto(id, file);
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

  const submitReport = () => {
    if (id === null || reportKind === null) return;
    report.mutate(
      { id, kind: reportKind, note: note.trim() === '' ? undefined : note.trim() },
      {
        onSuccess: () => {
          setReportOpen(false);
          setToast('謝謝回報，我們會看看');
        },
      },
    );
  };

  if (id === null) {
    return (
      <div className="sheet place">
        <div className="handle" />
        <p className="muted">找不到這家店</p>
      </div>
    );
  }

  if (detail.isPending) {
    return (
      <div className="sheet place">
        <div className="handle" />
        {detail.data === undefined && !isParity() ? (
          <Skeleton lines={3} height={40} radius={12} />
        ) : (
          <p className="muted">載入中…</p>
        )}
      </div>
    );
  }

  if (detail.isError || detail.data === undefined) {
    return (
      <>
        <div className="sheet place">
          <div className="handle" />
          <div className="pl-hd">
            <h2 className="big-t">找不到這家店</h2>
            <button type="button" className="rb" aria-label="關閉" onClick={close}>
              <Icon name="x" />
            </button>
          </div>
        </div>
        {toast === null ? null : (
          <div className="bm-toast" role="status">
            {toast}
          </div>
        )}
      </>
    );
  }

  const place = detail.data;
  const ratings = ratingLine(place);

  return (
    <>
      <div className="sheet place">
        <div className="handle" />
        <div className="pl-hd">
          <h2 className="big-t">{place.name}</h2>
          <button type="button" className="rb" aria-label="關閉" onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        <div className="pl-info">
          {statusLine(place)}
          <span className="muted pl-l">
            <span className="tag">
              <Icon name="walk" className="ic-s" />
              步行 {place.walkMin} 分
            </span>
            {ratings === null ? null : ratings}
          </span>
          <span className="muted pl-l pl-sp">
            <span>
              <Icon name="clock" className="ic-s" /> {hoursText(place)}
            </span>
            <span className="bm-hours-links">
              <button
                type="button"
                className="link u bm-parity-hide"
                style={{ fontSize: 13.5 }}
                onClick={confirmHours}
              >
                營業時間正確
              </button>
              <button
                type="button"
                className="link u"
                style={{ fontSize: 13.5 }}
                onClick={openReport}
              >
                時間不對
              </button>
            </span>
          </span>
          {place.latestFriendStamp === null ? null : (
            <span className="social pl-l">
              <Icon name="users" className="ic-s" />{' '}
              {`${place.latestFriendStamp.name} ${place.latestFriendStamp.minutesAgo} 分前在這裡蓋章`}
            </span>
          )}
        </div>
        <PlacePhotos place={place} onOpenPhoto={setViewerPhotoId} />
        <div className="bm-contrib">
          <div className="bm-contrib-links">
            <span className="bm-contrib-row">
              <button type="button" className="link u" onClick={openEdit}>
                編輯資訊
              </button>
              {place.canAddPhoto ? (
                <button
                  type="button"
                  className="link u bm-parity-hide"
                  data-testid="place-add-photo"
                  disabled={uploadingPhoto}
                  onClick={openPhotoPicker}
                >
                  新增照片
                </button>
              ) : null}
            </span>
            {place.source === 'user' && place.createdByName !== null ? (
              <span className="muted">{`由${place.createdByName}新增`}</span>
            ) : null}
          </div>
          <div className="chips">
            {place.tags.map((tag) => {
              const zh = CROWD_TAG_ZH.get(tag.key) ?? tag.key;
              return (
                <Chip
                  key={tag.key}
                  selected={tag.mine}
                  disabled={place.status === 'closed'}
                  onClick={() => toggleTag(tag.key, !tag.mine)}
                >
                  {tag.shown ? `${zh} · ${tag.votes} 人` : zh}
                </Chip>
              );
            })}
          </div>
          <div className="bm-comments">
            <div className="sec-t" style={{ marginTop: 0 }}>
              大家說
            </div>
            {place.comments.length === 0 ? (
              <span className="muted">還沒有人留言 · 蓋章後可以寫一句</span>
            ) : (
              place.comments.map((comment) => <CommentRow key={comment.id} comment={comment} />)
            )}
            {place.commentCount > 0 ? (
              <button
                type="button"
                className="link u bm-comment-more"
                onClick={() => void navigate(`/comments-list?id=${encodeURIComponent(place.id)}`)}
              >
                看全部
              </button>
            ) : null}
          </div>
        </div>
        <div className="pl-act">
          <button
            type="button"
            className="b ink"
            onClick={() => void navigate(`/map-nav?id=${encodeURIComponent(place.id)}`)}
          >
            出發
          </button>
          <button
            type="button"
            className="b coral"
            onClick={() => void navigate(`/meal-new?place=${encodeURIComponent(place.id)}`)}
          >
            約飯
          </button>
          <button
            type="button"
            className="b line"
            style={{ padding: 0 }}
            aria-label="收藏"
            aria-pressed={isFavourite}
            onClick={toggleFavourite}
          >
            <Icon name="bookmark" className={isFavourite ? 'bm-filled' : undefined} />
          </button>
          <button
            type="button"
            className="b line"
            style={{ padding: 0 }}
            aria-label="分享"
            onClick={() => sharePlace(place)}
          >
            <Icon name="share" />
          </button>
        </div>
      </div>

      {reportOpen ? (
        <>
          <div className="scrim" onClick={() => setReportOpen(false)} />
          <div className="modal bot bm-report">
            <h2 className="big-t" style={{ fontSize: 22 }}>
              哪裡不對？
            </h2>
            <div className="chips">
              {REPORT_OPTIONS.map((option) => (
                <Chip
                  key={option.key}
                  selected={reportKind === option.key}
                  onClick={() => setReportKind(option.key)}
                >
                  {option.zh}
                </Chip>
              ))}
            </div>
            <textarea
              className="bm-report-note"
              maxLength={200}
              placeholder="補充說明（選填）"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button
              type="button"
              className="b coral full"
              disabled={reportKind === null || report.isPending}
              onClick={submitReport}
            >
              送出
            </button>
          </div>
        </>
      ) : null}

      {viewerPhotoId === null ? null : (
        <PhotoViewerModal
          placeId={place.id}
          initialPhotoId={viewerPhotoId}
          onClose={() => setViewerPhotoId(null)}
          onToast={setToast}
        />
      )}

      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        data-testid="place-photo-input"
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
    </>
  );
}
