/** 店家卡片 (WP2.4, crowd tags and 大家說 in WP2.7). */
import {
  CROWD_TAGS,
  CROWD_TAG_MIN_VOTES,
  formatHHMM,
  taipeiDay,
  taipeiMinute,
} from '@bitemap/shared';
import type { CrowdTag, PlaceComment, PlaceDetail, ReportKind } from '@bitemap/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { cubicOut, prefersReducedMotion } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { isParity } from '../onboarding/parity';
import amaBentoHeroUrl from '../../assets/place-hero-ama-bento.jpg';
import placeHeroPlaceholderUrl from '../../assets/place-hero-placeholder.jpg';
import { Chip, Creature, Icon, Skeleton } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { PhotoViewerModal } from '../places/PhotoViewerModal';
import { PhotoUploadError, uploadPlacePhoto } from '../places/photoUpload';
import { browseOrigin, cuisineZh, formatRatingCount, priceLabel } from './browse';
import { useSheetDrag } from './useSheetDrag';
import { readMealDraft, writeMealDraft } from '../meals/mealDraft';
import { defaultMealSelection } from '../meals/mealNewModel';
import { useActiveMealPlaces } from '../meals/useActiveMealPlaces';
import type { PlaceMealGroup } from '../meals/useActiveMealPlaces';

const REPORT_OPTIONS: readonly { key: ReportKind; zh: string; desc: string }[] = [
  { key: 'hours_wrong', zh: '資訊或營業時間有誤', desc: '營業時間、店名或基本資料不正確' },
  { key: 'closed', zh: '地點不存在或已歇業', desc: '找不到這家店或已永久停業' },
  { key: 'wrong_location', zh: '地圖位置不正確', desc: '標記座標與實際位置有落差' },
  { key: 'other', zh: '其他問題', desc: '重複店家或其他需要修正的項目' },
];

/** Fallback full height before the sheet is measured (jsdom / SSR). */
export const DEFAULT_PLACE_SHEET_HEIGHT_PX = 680;

/**
 * Preview detent translateY for a full-height sheet: rested 44% down, so
 * ~56% of the sheet shows above the tab bar. Heights at or below 200 px
 * fall back to the default so an unmeasured sheet still snaps sensibly.
 */
export function computePlacePreviewY(sheetHeightPx: number): number {
  const h = sheetHeightPx > 200 ? sheetHeightPx : DEFAULT_PLACE_SHEET_HEIGHT_PX;
  return Math.round(h * 0.44);
}

/**
 * Fallback hero when a place has no photos: bento shops (and 阿嬤便當) show
 * their own bento photo instead of the generic ramen placeholder.
 */
function fallbackHeroFor(place: PlaceDetail): string {
  return place.name === '阿嬤便當' || place.category === 'bento'
    ? amaBentoHeroUrl
    : placeHeroPlaceholderUrl;
}

/** `營業時間 · 今天確認`, the freshness caption under the quick facts. */
function hoursText(place: PlaceDetail): string {
  if (place.hoursCheckedDaysAgo === null) return '營業時間未確認';
  if (place.hoursCheckedDaysAgo === 0) return '營業時間 · 今天確認';
  return `營業時間 · ${place.hoursCheckedDaysAgo} 天前確認`;
}

/** The middle quick fact: per-head price, else the rating count, else the walk. */
function priceFact(place: PlaceDetail): string {
  if (place.priceMin !== null && place.priceMin === place.priceMax) {
    return `人均 $${place.priceMin}`;
  }
  const price = priceLabel(place.priceMin, place.priceMax);
  if (price !== null) return `人均 ${price}`;
  if (place.ratingCount !== null && place.ratingCount > 0) {
    return `${formatRatingCount(place.ratingCount)} 則評分`;
  }
  return `步行 ${place.walkMin} 分`;
}

/** The third quick fact: when it closes, when it opens next, else unknown. */
function hoursFact(place: PlaceDetail): string {
  if (place.open === true) return place.closesAt === null ? '24 小時' : `到 ${place.closesAt}`;
  if (place.opensNext !== null) return `${place.opensNext} 開門`;
  if (place.open === false) return '休息中';
  return '時間未知';
}

/** The hero status pill: open/closed plus the walk, per the approved mockup. */
function HeroStatus({ place }: { place: PlaceDetail }) {
  if (place.open === true) {
    return (
      <span className="bm-pl2-status">
        <i className="bm-pl2-dot is-open" />
        {`營業中 · 步行 ${place.walkMin} 分`}
      </span>
    );
  }
  if (place.open === false) {
    return (
      <span className="bm-pl2-status">
        <i className="bm-pl2-dot" />
        {`休息中 · 步行 ${place.walkMin} 分`}
      </span>
    );
  }
  return <span className="bm-pl2-status">{`步行 ${place.walkMin} 分`}</span>;
}

/** The social-proof line: the latest friend stamp, or how many friends came. */
function socialProofText(place: PlaceDetail): string | null {
  if (place.latestFriendStamp !== null) {
    const stamp = `${place.latestFriendStamp.name} ${place.latestFriendStamp.minutesAgo} 分前蓋章`;
    return place.friendsVisited > 1 ? `${stamp} · 共 ${place.friendsVisited} 位朋友去過` : stamp;
  }
  if (place.friendsVisited > 0) {
    const visits = `${place.friendsVisited} 位朋友最近吃過`;
    return place.commentCount > 0 ? `${visits} · ${place.commentCount} 則筆記` : visits;
  }
  return null;
}

/** The full-bleed hero photo: tapping it opens the photo viewer (§21.5). */
function HeroPhoto({
  photo,
  onOpen,
}: {
  photo: PlaceDetail['photos'][number];
  onOpen: (photoId: string) => void;
}) {
  return (
    <button
      type="button"
      className="bm-pl2-hero-media"
      data-testid="place-photo-tile"
      data-photo-id={photo.id}
      aria-label="檢視照片"
      onClick={() => onOpen(photo.id)}
    >
      <img className="bm-photo-img" src={photo.url} alt="" />
    </button>
  );
}

/** The report flag, drawn inline so the 38 px hero button stays crisp. */
function FlagGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 21V4" />
      <path d="M4 5h12l-2 4 2 4H4" />
    </svg>
  );
}

/** `M/D` in Taipei, as the comment rows print it. */
function commentDay(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

function CommentRow({ comment }: { comment: PlaceComment }) {
  return (
    <div className="bm-comment-row bm-pl2-review">
      <div className="bm-comment-tx">
        <span className="bm-comment-by">
          {comment.name}
          <span className="bm-pl2-review-day">{`· ${commentDay(comment.at)}`}</span>
        </span>
        <p className="bm-pl2-review-text">{comment.text}</p>
      </div>
      <Creature
        species={comment.species}
        colour={comment.colour}
        hat={comment.hat}
        acc={comment.acc}
        frame="visual"
        size={26}
      />
    </div>
  );
}

function mealGroupPath(group: PlaceMealGroup): string {
  return group.kind === 'mine'
    ? `/meal?id=${encodeURIComponent(group.mealId)}`
    : `/table?id=${encodeURIComponent(group.mealId)}`;
}

function mealGroupKindZh(group: PlaceMealGroup): string {
  return group.kind === 'mine' ? '我的飯局' : '開放飯局';
}

/** Up to two mini member creatures for a meal group row. */
function MealGroupAvatars({ group }: { group: PlaceMealGroup }) {
  return (
    <>
      {group.avatars.slice(0, 2).map((avatar, index) => (
        <Creature
          key={index}
          species={avatar.species}
          colour={avatar.colour}
          hat={avatar.hat}
          acc={avatar.acc}
          frame="visual"
          size={28}
        />
      ))}
    </>
  );
}

/**
 * The `有約飯進行中` section of the place sheet: one compact tappable card
 * for a single group, or a header pill plus one row per group when several
 * meals (mine and/or open tables) are active at this restaurant.
 */
function PlaceMealGroupsSection({
  groups,
  onOpen,
}: {
  groups: readonly PlaceMealGroup[];
  onOpen: (group: PlaceMealGroup) => void;
}) {
  if (groups.length === 0) return null;
  const [onlyGroup] = groups;
  if (groups.length === 1 && onlyGroup !== undefined) {
    const group = onlyGroup;
    return (
      <>
        <span className="pl-l">
          <span className="tag coral">有約飯進行中</span>
        </span>
        <div className="rows">
          <button type="button" className="row" onClick={() => onOpen(group)}>
            <MealGroupAvatars group={group} />
            <span className="tx">
              <b>{group.title}</b>
              <small className="muted">
                {group.joinedCount} 人 · {formatHHMM(taipeiMinute(group.meetAt))} ·{' '}
                {mealGroupKindZh(group)}
              </small>
            </span>
            <span className="end">
              <span>{group.kind === 'mine' ? '回到飯局' : '查看飯局'}</span>
              <Icon name="chev" className="ic-s" />
            </span>
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <span className="pl-l">
        <span className="tag coral">有 {groups.length} 組約飯進行中</span>
      </span>
      <div className="rows" style={{ gap: 6 }}>
        {groups.map((group) => (
          <button key={group.mealId} type="button" className="row" onClick={() => onOpen(group)}>
            <MealGroupAvatars group={group} />
            <span className="tx">
              <b>{group.title}</b>
              <small className="muted">
                {group.joinedCount}/{group.capacity} 人 · {formatHHMM(taipeiMinute(group.meetAt))}
              </small>
            </span>
            <span className="end">
              <span className="tag">{mealGroupKindZh(group)}</span>
              <Icon name="chev" className="ic-s" />
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

const CROWD_TAG_ZH = new Map(CROWD_TAGS.map((tag) => [tag.key, tag.zh]));

export function MapPlaceSheet({
  onExpandedChange,
}: { onExpandedChange?: (expanded: boolean) => void } = {}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const engine = useMapEngine();
  const { session } = useSession();
  const signedIn = session !== null;
  const origin = browseOrigin(engine);
  const { groupsByPlace, mealIdByPlace } = useActiveMealPlaces(signedIn, origin);
  const myMeals = useQuery({
    ...trpc.meals.listMine.queryOptions({ limit: 20 }),
    enabled: signedIn,
    retry: false,
  });
  const choosingMeal = myMeals.data?.items.find(
    (item) => item.state === 'choosing' && item.mode === 'swipe',
  );
  const activeMeal = useQuery({
    ...trpc.meals.get.queryOptions({ id: choosingMeal?.id ?? '' }),
    enabled: choosingMeal !== undefined,
    retry: false,
  });
  const addOption = useMutation(
    trpc.meals.addOption.mutationOptions({
      onSuccess: () => {
        if (choosingMeal !== undefined) {
          void queryClient.invalidateQueries({
            queryKey: trpc.meals.get.queryKey({ id: choosingMeal.id }),
          });
        }
      },
      onError: (error) => setToast(error.message || '無法新增候選餐廳'),
    }),
  );
  const id = new URLSearchParams(location.search).get('id');
  const detailInput = { id: id ?? '', ...origin };

  const detail = useQuery({
    ...trpc.places.get.queryOptions(detailInput),
    enabled: id !== null && id.length > 0,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const isSwitching = detail.isPlaceholderData;

  const [favourite, setFavourite] = useState<boolean | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportKind, setReportKind] = useState<ReportKind | null>(null);
  const [note, setNote] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [viewerPhotoId, setViewerPhotoId] = useState<string | null>(null);
  // Which of the place's photos the hero banner shows (max 3, §21.5).
  const [photoIndex, setPhotoIndex] = useState(0);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const [reviewJumpRequest, setReviewJumpRequest] = useState(0);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // Set on 出發 so unmount cleanup does not reset map padding mid-transition
  // into MapNavScreen (which owns the camera from there on).
  const navigatingToNavRef = useRef(false);

  // Google Maps-style two-state sheet: fixed-height preview that expands to
  // full info on pull-up (handle tap toggles). Every newly tapped place
  // opens cleanly in preview.
  const [expanded, setExpanded] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const parity = isParity();
  // Reset to preview when the tapped place changes (adjust state during
  // render; an effect doing this trips react-hooks/set-state-in-effect).
  const [expandedForId, setExpandedForId] = useState(id);
  if (id !== expandedForId) {
    setExpandedForId(id);
    setExpanded(false);
    setPhotoIndex(0);
    setFavourite(null);
    setReportOpen(false);
    setReportKind(null);
    setNote('');
    setViewerPhotoId(null);
  }

  useEffect(() => {
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
  }, [id]);

  const close = () => {
    engine?.selectPlace(null);
    void navigate('/', { replace: true });
  };

  // Non-parity the sheet is anchored at full height permanently and rests
  // at the preview detent via `transform` only (the drag hook owns the
  // offset), so expanding glides on the compositor with no height reflow
  // and no gap ever opens above the tab bar. Track the real height so the
  // detent scales on every phone; the fallback keeps it sane before
  // measurement (and in jsdom). The callback ref re-runs the observer when
  // the loading/error placeholders swap for the real sheet.
  const [sheetHeight, setSheetHeight] = useState<number | undefined>(undefined);
  const [sheetElement, setSheetElement] = useState<HTMLDivElement | null>(null);
  const sheetCallbackRef = useCallback((node: HTMLDivElement | null) => {
    sheetRef.current = node;
    setSheetElement(node);
  }, []);
  const sheetHeightPx =
    sheetHeight !== undefined && sheetHeight > 200 ? sheetHeight : DEFAULT_PLACE_SHEET_HEIGHT_PX;
  const previewY = computePlacePreviewY(sheetHeightPx);

  useEffect(() => {
    if (sheetElement === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const height = sheetRef.current?.getBoundingClientRect().height ?? 0;
      if (height > 0) {
        setSheetHeight((prev) => (prev === height ? prev : height));
      }
    });
    observer.observe(sheetElement);
    return () => observer.disconnect();
  }, [sheetElement]);

  const sheetDrag = useSheetDrag({
    mode: expanded ? 'expanded' : 'normal',
    sheetRef,
    scrollRef,
    enabled: !parity,
    restOffsetPx: parity ? undefined : expanded ? 0 : previewY,
    dragBounds: parity ? undefined : { min: 0, max: sheetHeightPx },
    compensateLockOffset: true,
    downwardOnly: expanded,
    canStartDrag: (event) => {
      // Text fields keep native focus and selection: never start a drag there.
      const target = event.target instanceof Node ? event.target : null;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return false;
      }
      // In preview, any vertical swipe anywhere on the sheet drags it.
      if (!expanded) return true;
      // In expanded, dragging inside the scroll area only starts at its
      // top (the touchmove handoff in the hook takes over there too);
      // anywhere else on the sheet always drags.
      const scroller = scrollRef.current;
      if (scroller !== null && target !== null && scroller.contains(target)) {
        return scroller.scrollTop <= 1;
      }
      return true;
    },
    onPullUp: () => setExpanded(true),
    onPullDown: () => {
      if (expanded) {
        setExpanded(false);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
      } else {
        close();
      }
    },
  });

  const favorite = useMutation(
    trpc.places.favorite.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.places.favorites.queryKey() });
        void queryClient.invalidateQueries({ queryKey: trpc.places.get.queryKey() });
      },
      onError: () => setFavourite(null),
    }),
  );
  const report = useMutation(trpc.places.report.mutationOptions());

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
    if (id !== null) selectPlaceRef.current?.(id);
  }, [id]);
  useEffect(
    () => () => {
      selectPlaceRef.current?.(null);
    },
    [],
  );

  // Centre the opened place in the visible map area above the sheet: the
  // bottom padding reserves the sheet (plus the tab bar below it), so the
  // place lands dead-center of what the user can actually see. Keyed on the
  // place primitives so refetches (votes, favourites) do not re-centre.
  const map = engine?.map ?? null;
  const centredPlaceId = detail.data?.id;
  const centredLat = detail.data?.lat;
  const centredLng = detail.data?.lng;
  const mapRef = useRef(map);
  const parityRef = useRef(parity);
  useEffect(() => {
    mapRef.current = map;
    parityRef.current = parity;
  });
  useEffect(() => {
    if (parity || map === null || centredLat === undefined || centredLng === undefined) {
      return;
    }
    // While switching places the data is still the previous place's
    // (placeholder): never re-ease to it, and never reset the padding —
    // the camera stays put until the new place resolves.
    if (detail.isPlaceholderData || centredPlaceId !== id) {
      return;
    }
    const tabHeight = document.querySelector('.ph-tabs')?.getBoundingClientRect().height ?? 82;
    // The sheet is full-height in the DOM now; only the part above the
    // preview detent overlaps the map, so reserve that visible part (plus
    // the tab bar below it) instead of the whole sheet height.
    const visibleHeight =
      sheetHeight === undefined || sheetHeight <= 0
        ? Math.round(window.innerHeight * 0.46)
        : Math.max(240, sheetHeightPx - previewY);
    const bottomPadding = Math.round(visibleHeight + tabHeight);
    map.easeTo({
      center: [centredLng, centredLat],
      padding: { top: 0, left: 0, right: 0, bottom: bottomPadding },
      duration: prefersReducedMotion() ? 0 : 450,
      easing: cubicOut,
    });
  }, [
    parity,
    map,
    centredPlaceId,
    centredLat,
    centredLng,
    sheetHeight,
    sheetHeightPx,
    previewY,
    id,
    detail.isPlaceholderData,
  ]);
  // Unmount only: give the sheet's padding back to the bare map. Kept out
  // of the centering effect so switching places never flashes it to zero.
  useEffect(
    () => () => {
      if (
        parityRef.current ||
        mapRef.current === null ||
        navigatingToNavRef.current ||
        window.location.pathname === '/map-nav'
      ) {
        return;
      }
      mapRef.current.easeTo({
        padding: { top: 0, left: 0, right: 0, bottom: 0 },
        duration: prefersReducedMotion() ? 0 : 320,
        easing: cubicOut,
      });
    },
    [],
  );

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    onExpandedChange?.(expanded);
  }, [expanded, onExpandedChange]);

  useEffect(() => {
    if (!expanded || reviewJumpRequest === 0) return undefined;
    const timer = window.setTimeout(
      () => {
        const scroller = scrollRef.current;
        const reviews = scroller?.querySelector<HTMLElement>('#bm-place-reviews');
        if (scroller !== null && scroller !== undefined && reviews != null) {
          const top = reviews.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
          scroller.scrollTo({
            top: scroller.scrollTop + top,
            behavior: prefersReducedMotion() ? 'instant' : 'smooth',
          });
        }
      },
      prefersReducedMotion() ? 0 : 320,
    );
    return () => window.clearTimeout(timer);
  }, [expanded, reviewJumpRequest]);

  useEffect(() => {
    return () => {
      onExpandedChange?.(false);
    };
  }, [onExpandedChange]);

  useEffect(() => {
    if (!reportOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setReportOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reportOpen]);

  const openReport = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    setReportKind(null);
    setNote('');
    setReportOpen(true);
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

  const openReviews = () => {
    setReviewJumpRequest((request) => request + 1);
    setExpanded(true);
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

  if (detail.isPending && detail.data === undefined) {
    return (
      <div className="sheet place">
        <div className="handle" />
        {detail.data === undefined && !parity ? (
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
  const placeGroups = groupsByPlace.get(place.id) ?? [];
  const myActiveMeal = placeGroups.find((group) => group.kind === 'mine') ?? null;
  const inActiveMealId = myActiveMeal?.mealId ?? mealIdByPlace.get(place.id) ?? null;

  // The hero shows one of the (at most three) photos; clamp when one is hidden.
  const photoCount = place.photos.length;
  const safePhotoIndex = photoCount === 0 ? 0 : Math.min(photoIndex, photoCount - 1);
  const activePhoto = place.photos[safePhotoIndex];
  const socialText = socialProofText(place);

  void draftRevision;
  const mealDraft = readMealDraft();
  const mealInDraft =
    mealDraft !== null &&
    ((mealDraft.mode === 'fixed' && mealDraft.place?.id === place.id) ||
      mealDraft.candidates.some((item) => item.id === place.id));
  const mealCtaLabel =
    inActiveMealId !== null || mealInDraft
      ? '回到飯局'
      : choosingMeal === undefined
        ? '揪團約飯'
        : '加入飯局';

  const openPhotoViewer = (photoId: string) => setViewerPhotoId(photoId);
  const cyclePhoto = () => {
    if (activePhoto === undefined) return;
    if (photoCount > 1) {
      setPhotoIndex((current) => (current + 1) % photoCount);
    } else {
      setViewerPhotoId(activePhoto.id);
    }
  };

  // Non-parity the action bar docks as a sibling right above the tab bar:
  // it stays pinned (offset 0) while the sheet drags between preview and
  // expanded, and only glides down with the sheet when a downward drag
  // from preview goes past the preview detent toward closing.
  const liveY = sheetDrag.offsetY ?? (expanded ? 0 : previewY);
  const dockOffsetY = Math.max(0, liveY - previewY);
  const placeAct = (
    <div
      className={
        parity
          ? 'pl-act'
          : `pl-act bm-place-act-dock${sheetDrag.isDragging ? ' bm-sheet-dragging' : ''}`
      }
      style={parity ? undefined : { transform: `translateY(${dockOffsetY}px)` }}
    >
      <button
        type="button"
        className="b coral bm-pl2-cta-nav"
        onClick={() => {
          navigatingToNavRef.current = true;
          void navigate(`/map-nav?id=${encodeURIComponent(place.id)}`);
        }}
      >
        <Icon name="send" className="ic-s" />
        出發導航
      </button>
      <button
        type="button"
        className="b line bm-pl2-cta-meal"
        onClick={() => {
          void (async () => {
            const draft = readMealDraft();
            if (
              draft !== null &&
              choosingMeal !== undefined &&
              !(await confirmInApp({
                title: '將餐廳加入哪裡？',
                description: '可加入目前草稿，或加入正在投票的共同選店飯局。',
                confirmLabel: '加入草稿',
                cancelLabel: '加入進行中的飯局',
              }))
            ) {
              addOption.mutate({ id: choosingMeal.id, placeId: place.id });
              return;
            }
            if (draft === null && myActiveMeal !== null) {
              void navigate(`/meal?id=${encodeURIComponent(myActiveMeal.mealId)}`);
              return;
            }
            if (draft === null && inActiveMealId !== null) {
              void navigate(`/meal?id=${encodeURIComponent(inActiveMealId)}`);
              return;
            }
            if (draft === null && choosingMeal !== undefined) {
              if (activeMeal.data?.options.some((option) => option.placeId === place.id)) {
                void navigate(`/meal?id=${encodeURIComponent(choosingMeal.id)}`);
                return;
              }
              addOption.mutate({ id: choosingMeal.id, placeId: place.id });
            } else if (draft === null) {
              writeMealDraft({
                time: defaultMealSelection(Date.now()),
                meet: null,
                mode: 'fixed',
                place: { id: place.id, name: place.name },
                candidates: [],
                searchState: { query: '', cuisine: null, budgetMax: null },
                inviteUserIds: [],
                lineInvite: false,
                openToNearby: false,
                approvalRequired: true,
                womenOnly: false,
                sameSchoolOnly: false,
              });
              void navigate('/meal-new');
            } else if (draft.mode === 'fixed') {
              if (draft.place?.id === place.id) {
                void navigate('/meal-new');
              } else if (
                await confirmInApp({
                  title: '替換指定店家？',
                  confirmLabel: '替換',
                  destructive: true,
                })
              ) {
                writeMealDraft({ ...draft, place: { id: place.id, name: place.name } });
                setDraftRevision((current) => current + 1);
              }
            } else if (draft.candidates.some((item) => item.id === place.id)) {
              void navigate('/meal-new');
            } else {
              writeMealDraft({
                ...draft,
                candidates: [...draft.candidates, { id: place.id, name: place.name }],
              });
              setDraftRevision((current) => current + 1);
            }
          })();
        }}
      >
        {mealCtaLabel}
      </button>
      <button
        type="button"
        className="b line bm-pl2-cta-fav"
        aria-label="收藏"
        aria-pressed={isFavourite}
        onClick={toggleFavourite}
      >
        <Icon name="bookmark" className={isFavourite ? 'bm-filled' : undefined} />
      </button>
    </div>
  );

  return (
    <>
      <div
        className={`sheet place${
          parity ? '' : expanded ? ' bm-place-expanded' : ' bm-place-preview'
        }${parity ? '' : ' bm-sheet-detents'}${sheetDrag.className}`}
        style={sheetDrag.style}
        ref={sheetCallbackRef}
        aria-busy={isSwitching || undefined}
        onClickCapture={sheetDrag.onClickCapture}
        {...(parity ? {} : sheetDrag.dragProps)}
      >
        <div
          className={isSwitching ? 'bm-place-sc bm-place-switching' : 'bm-place-sc'}
          ref={scrollRef}
        >
          {parity ? <div className="handle" /> : null}
          <section className="bm-pl2-hero">
            {parity ? null : (
              <button
                type="button"
                className="handle bm-pl2-handle"
                aria-label={expanded ? '收合店家資訊' : '展開完整資訊'}
                aria-expanded={expanded}
                aria-controls="bm-place-details"
                onClick={() => {
                  if (expanded && scrollRef.current !== null) scrollRef.current.scrollTop = 0;
                  setExpanded((prev) => !prev);
                }}
              />
            )}
            {activePhoto === undefined ? (
              <div className="bm-pl2-hero-media">
                <img
                  className="bm-pl2-hero-img bm-photo-img"
                  src={fallbackHeroFor(place)}
                  alt={place.name}
                  draggable={false}
                />
              </div>
            ) : (
              <HeroPhoto photo={activePhoto} onOpen={openPhotoViewer} />
            )}
            <div className="bm-pl2-hero-top">
              <button type="button" className="bm-pl2-hero-btn" aria-label="關閉" onClick={close}>
                <Icon name="x" />
              </button>
              <span className="bm-pl2-hero-top-right">
                <button
                  type="button"
                  className="bm-pl2-hero-btn"
                  data-testid="place-report-btn"
                  aria-label="回報店家問題"
                  title="回報店家問題"
                  onClick={openReport}
                >
                  <FlagGlyph />
                </button>
                <button
                  type="button"
                  className="bm-pl2-hero-btn"
                  aria-label="分享"
                  onClick={() => sharePlace(place)}
                >
                  <Icon name="share" />
                </button>
              </span>
            </div>
            <div className="bm-pl2-hero-bot">
              <HeroStatus place={place} />
              {activePhoto === undefined ? (
                place.canAddPhoto ? (
                  <button
                    type="button"
                    className="bm-pl2-addphoto"
                    data-testid="place-add-photo"
                    disabled={uploadingPhoto}
                    onClick={openPhotoPicker}
                  >
                    + 新增照片
                  </button>
                ) : null
              ) : (
                <button
                  type="button"
                  className="bm-pl2-count"
                  aria-label="切換照片"
                  onClick={cyclePhoto}
                >{`${safePhotoIndex + 1} / ${photoCount}`}</button>
              )}
            </div>
          </section>

          <div className="bm-pl2-band">
            <div className="pl-hd bm-pl2-head">
              <h2 className="big-t bm-pl2-name">{place.name}</h2>
              {place.rating === null ? null : (
                <button
                  type="button"
                  className="bm-pl2-rating"
                  aria-label="查看店家評分與評論"
                  onClick={openReviews}
                >{`${place.rating.toFixed(1)} ★`}</button>
              )}
            </div>
            <div className="pl-info bm-pl2-facts">
              <div className="bm-pl2-facts-grid">
                <span className="bm-pl2-fact">
                  <span className="bm-pl2-fact-v">{cuisineZh(place.category)}</span>
                </span>
                <span className="bm-pl2-fact">
                  <span className="bm-pl2-fact-v">{priceFact(place)}</span>
                </span>
                <span className="bm-pl2-fact">
                  <span className="bm-pl2-fact-v">{hoursFact(place)}</span>
                </span>
              </div>
              <span className="bm-pl2-fresh">{hoursText(place)}</span>
            </div>
            {socialText === null ? null : (
              <div className="bm-pl2-social">
                <Icon name="users" className="ic-s" />
                <span className="bm-pl2-social-tx">{socialText}</span>
              </div>
            )}
            <PlaceMealGroupsSection
              groups={placeGroups}
              onOpen={(group) => void navigate(mealGroupPath(group))}
            />
          </div>

          <div className="bm-pl2-body bm-contrib">
            <section className="bm-comments bm-pl2-reviews" id="bm-place-reviews">
              <div className="bm-pl2-sec-head">
                <h3 className="bm-pl2-sec-title">食客真實回饋</h3>
                {place.commentCount > 0 ? (
                  <button
                    type="button"
                    className="bm-pl2-sec-more"
                    onClick={() =>
                      void navigate(`/comments-list?id=${encodeURIComponent(place.id)}`)
                    }
                  >
                    看全部
                  </button>
                ) : null}
              </div>
              {place.comments.length === 0 ? (
                <p className="bm-pl2-empty">還沒有人留言 · 蓋章後可以寫一句</p>
              ) : (
                <div className="bm-pl2-review-list">
                  {place.comments.map((comment) => (
                    <CommentRow key={comment.id} comment={comment} />
                  ))}
                </div>
              )}
            </section>

            {photoCount > 1 ? (
              <div className="bm-pl2-thumbs">
                {place.photos.map((photo, index) => (
                  <button
                    key={photo.id}
                    type="button"
                    className={`bm-pl2-thumb${index === safePhotoIndex ? ' is-on' : ''}`}
                    data-testid="place-photo-tile"
                    data-photo-id={photo.id}
                    aria-label="檢視照片"
                    onClick={() => {
                      setPhotoIndex(index);
                      openPhotoViewer(photo.id);
                    }}
                  >
                    <img className="bm-photo-img" src={photo.url} alt="" />
                  </button>
                ))}
                {place.canAddPhoto ? (
                  <button
                    type="button"
                    className="bm-pl2-thumb bm-pl2-thumb-add"
                    aria-label="新增照片"
                    disabled={uploadingPhoto}
                    onClick={openPhotoPicker}
                  >
                    <Icon name="plus" />
                  </button>
                ) : null}
              </div>
            ) : null}

            <section className="bm-pl2-tags" id="bm-place-details">
              <h3 className="bm-pl2-sec-title">大家覺得這家店</h3>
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
            </section>

            <div className="bm-pl2-util">
              <button type="button" className="link q bm-pl2-util-link" onClick={openEdit}>
                編輯資訊
              </button>
              {place.canAddPhoto ? (
                <button
                  type="button"
                  className="link q bm-pl2-util-link"
                  disabled={uploadingPhoto}
                  onClick={openPhotoPicker}
                >
                  新增照片
                </button>
              ) : null}
              {place.source === 'user' && place.createdByName !== null ? (
                <span className="bm-pl2-util-by">{`由${place.createdByName}新增`}</span>
              ) : null}
            </div>
          </div>
        </div>
        {parity ? placeAct : null}
      </div>
      {parity ? null : placeAct}

      {reportOpen ? (
        <>
          <div className="scrim bm-report-scrim" onClick={() => setReportOpen(false)} />
          <div
            className="modal mid anim-up bm-report"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bm-report-title"
          >
            <div className="bm-report-hd">
              <span className="bm-report-hd-left">
                <span className="bm-report-badge" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 21V4" />
                    <path d="M4 5h12l-2 4 2 4H4" />
                  </svg>
                </span>
                <h2 id="bm-report-title" className="big-t bm-report-title">
                  回報店家問題
                </h2>
              </span>
              <button
                type="button"
                className="rb"
                aria-label="關閉"
                onClick={() => setReportOpen(false)}
              >
                <Icon name="x" />
              </button>
            </div>
            <p className="muted bm-report-sub">請選擇要回報的項目，幫助大家更新資訊</p>
            <div className="bm-report-options" role="radiogroup" aria-label="回報原因">
              {REPORT_OPTIONS.map((option) => {
                const selected = reportKind === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`bm-report-opt${selected ? ' is-selected' : ''}`}
                    onClick={() => setReportKind(option.key)}
                  >
                    <span className="bm-report-opt-copy">
                      <span className="bm-report-opt-title">{option.zh}</span>
                      <span className="bm-report-opt-desc">{option.desc}</span>
                    </span>
                    <span className="bm-report-opt-dot" aria-hidden="true">
                      {selected ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
            <textarea
              className="bm-report-note"
              maxLength={200}
              placeholder="補充說明（選填）"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="bm-report-actions">
              <button type="button" className="b line" onClick={() => setReportOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="b coral"
                disabled={reportKind === null || report.isPending}
                onClick={submitReport}
              >
                送出回報
              </button>
            </div>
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
