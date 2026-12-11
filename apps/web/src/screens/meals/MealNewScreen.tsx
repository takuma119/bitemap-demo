/**
 * 發起約飯 (`screens.md` §2): the time wheel, the meeting-point mini map, the
 * swipe/fixed choice, friends and the open-to-nearby rules. The draft survives
 * the round trip through 選一家店 in sessionStorage.
 */
import { MEAL_DEFAULT_CAPACITY, MEAL_MINI_MAP_ZOOM } from '@bitemap/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTheme } from '../../app/theme';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { buildMapStyle } from '../../map/styles';
import { Button, Chip, Icon, Modal, Page, Seg, Toggle } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { clearMealDraft, readMealDraft, writeMealDraft } from './mealDraft';
import type { MealDraft, MealDraftPlace } from './mealDraft';
import {
  MEAL_HOURS,
  MEAL_MINUTES,
  defaultMealSelection,
  mealTimeSummary,
  resolveMealSelection,
  selectionInstant,
  selectionValid,
  snapMeet,
  type MealTimeSelection,
  type MeetSnap,
  type MeetSpot,
} from './mealNewModel';

const SEARCH_HEIGHT = 44;

interface MiniMapProps {
  center: { lat: number; lng: number };
  meet: MeetSnap | null;
  spots: readonly MeetSpot[];
  onPick: (snap: MeetSnap | null) => void;
}

/**
 * A second, non-interactive MapLibre instance (the shared map is hidden on
 * this route). A DOM click on the container is unprojected and snapped to the
 * nearest town spot; the instance is removed on unmount.
 */
function MiniMap({ center, meet, spots, onPick }: MiniMapProps): ReactNode {
  const { resolved } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [pin, setPin] = useState<{ left: number; top: number } | null>(null);
  const spotsRef = useRef(spots);
  const onPickRef = useRef(onPick);

  useEffect(() => {
    spotsRef.current = spots;
  }, [spots]);
  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || mapRef.current !== null) return undefined;
    const instance = new maplibregl.Map({
      container,
      style: buildMapStyle(resolved === 'dark' ? 'dark' : 'light'),
      center: [center.lng, center.lat],
      zoom: MEAL_MINI_MAP_ZOOM,
      interactive: false,
      attributionControl: false,
    });
    mapRef.current = instance;
    instance.on('load', () => setReady(true));
    return () => {
      mapRef.current = null;
      setReady(false);
      instance.remove();
    };
  }, [center.lat, center.lng, resolved]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || container === null || !ready || meet === null) return;
    const point = map.project([meet.lng, meet.lat]);
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    setPin({ left: (point.x / width) * 100, top: (point.y / height) * 100 });
  }, [meet, ready]);

  const pick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || container === null || !ready) return;
    const rect = container.getBoundingClientRect();
    const point = map.unproject([event.clientX - rect.left, event.clientY - rect.top]);
    onPickRef.current(snapMeet(spotsRef.current, point.lat, point.lng));
  };

  return (
    <div className="mini-map" ref={containerRef} onClick={pick}>
      {pin === null ? null : (
        <div className="mpin" style={{ left: `${pin.left}%`, top: `${pin.top}%` }}>
          <span className="lbl sel">{meet?.label ?? ''}</span>
          <span style={{ color: 'var(--c-coral-hi)', marginTop: '-2px' }}>
            <Icon name="pin" className="ic-l" />
          </span>
        </div>
      )}
    </div>
  );
}

function isMeetSpot(meet: MeetSnap | null): { spotId: string } | null {
  return meet?.kind === 'spot' ? { spotId: meet.spotId } : null;
}

export function MealNewScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/meals-home');
  const engine = useMapEngine();
  const now = useState(() => Date.now())[0];

  const [initial] = useState<MealDraft | null>(() => readMealDraft());
  const [time, setTime] = useState<MealTimeSelection>(
    () => initial?.time ?? defaultMealSelection(now),
  );
  const [meetState, setMeet] = useState<MeetSnap | null>(initial?.meet ?? null);
  const [mode, setMode] = useState<'swipe' | 'fixed'>(initial?.mode ?? 'swipe');
  const [place, setPlace] = useState<MealDraftPlace | null>(initial?.place ?? null);
  const [candidates, setCandidates] = useState<MealDraftPlace[]>(initial?.candidates ?? []);
  const [openToNearby, setOpenToNearby] = useState(initial?.openToNearby === true);
  const [approvalRequired, setApprovalRequired] = useState(initial?.approvalRequired !== false);
  const [womenOnly, setWomenOnly] = useState(initial?.womenOnly === true);
  const [sameSchoolOnly, setSameSchoolOnly] = useState(initial?.sameSchoolOnly === true);
  const [toast, setToast] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const onboarded = session.data?.onboardingDone === true;
  const me = useQuery({ ...trpc.me.get.queryOptions(), enabled: onboarded, retry: false });

  const anchor = engine?.fix ?? null;
  const profileTown =
    me.data?.town === null || me.data?.town === undefined
      ? null
      : { lat: me.data.town.centerLat, lng: me.data.town.centerLng };
  const nearest = useQuery({
    ...trpc.towns.nearest.queryOptions(anchor ?? profileTown ?? DEFAULT_MAP_CENTER),
    retry: false,
  });
  const townId = nearest.data?.town.id ?? null;
  const town = useQuery({
    ...trpc.towns.get.queryOptions({ id: townId ?? '' }),
    enabled: townId !== null,
    retry: false,
  });

  const spots: MeetSpot[] = useMemo(
    () =>
      (town.data?.spots ?? []).map((spot) => ({
        id: spot.id,
        name: spot.name,
        lat: spot.lat,
        lng: spot.lng,
      })),
    [town.data?.spots],
  );

  // Without a draft, the meeting point starts at the town's first spot.
  const firstSpot = spots[0];
  const meet = useMemo<MeetSnap | null>(
    () =>
      meetState ??
      (firstSpot === undefined
        ? null
        : {
            kind: 'spot',
            spotId: firstSpot.id,
            label: firstSpot.name,
            lat: firstSpot.lat,
            lng: firstSpot.lng,
          }),
    [meetState, firstSpot],
  );

  const selection = useMemo(() => resolveMealSelection(now, time), [now, time]);
  const meetAt = selectionInstant(now, selection);
  const meetAtIsValid = selectionValid(now, selection);

  const genderIsFemale = me.data?.gender === 'female';
  const schoolVerified = me.data?.school?.verified === true;
  const canSubmit =
    onboarded &&
    meetAtIsValid &&
    meet !== null &&
    (mode === 'swipe' ? candidates.length > 0 : place !== null);

  const draftOf = (): MealDraft => ({
    time: selection,
    meet,
    mode,
    place,
    candidates,
    searchState: initial?.searchState ?? { query: '', cuisine: null, budgetMax: null },
    inviteUserIds: [],
    lineInvite: false,
    openToNearby,
    approvalRequired,
    womenOnly,
    sameSchoolOnly,
  });

  // Keep the round-trip copy current; 選一家店 reads it when it returns.
  useEffect(() => {
    if (!onboarded) return;
    writeMealDraft({
      time: selection,
      meet,
      mode,
      place,
      candidates,
      searchState: initial?.searchState ?? { query: '', cuisine: null, budgetMax: null },
      inviteUserIds: [],
      lineInvite: false,
      openToNearby,
      approvalRequired,
      womenOnly,
      sameSchoolOnly,
    });
  }, [
    selection,
    meet,
    mode,
    place,
    candidates,
    initial?.searchState,
    openToNearby,
    approvalRequired,
    womenOnly,
    sameSchoolOnly,
    onboarded,
  ]);

  const openPicker = (pickerMode: 'swipe' | 'fixed' = mode) => {
    writeMealDraft(draftOf());
    void navigate(`/place-picker?mode=${pickerMode}`);
  };
  const openMeetPicker = () => {
    writeMealDraft(draftOf());
    void navigate('/place-picker?purpose=meet');
  };

  const create = useMutation(
    trpc.meals.create.mutationOptions({
      onError: (error) => setToast(error.message || '建立失敗，請再試一次'),
    }),
  );

  const submit = async () => {
    if (!canSubmit || meet === null || create.isPending) return;
    const meetInput = isMeetSpot(meet) ?? { lat: meet.lat, lng: meet.lng, label: meet.label };
    try {
      const created = await create.mutateAsync({
        meetAt,
        meet: meetInput,
        mode,
        ...(mode === 'fixed' && place !== null ? { placeId: place.id } : {}),
        ...(mode === 'swipe' ? { candidatePlaceIds: candidates.map((item) => item.id) } : {}),
        foodKeys: [],
        budgetMax: null,
        inviteUserIds: [],
        openToNearby,
        approvalRequired: openToNearby ? approvalRequired : false,
        womenOnly: openToNearby && genderIsFemale ? womenOnly : false,
        sameSchoolOnly: openToNearby && schoolVerified ? sameSchoolOnly : false,
        capacity: MEAL_DEFAULT_CAPACITY,
      });
      clearMealDraft();
      void navigate(`/meal?id=${encodeURIComponent(created.id)}`, { replace: true });
    } catch {
      /* the mutation's onError shows the toast */
    }
  };

  const chooseMode = async (next: 'swipe' | 'fixed') => {
    if (next === 'fixed' && candidates.length > 0) {
      const selected = candidates[0] ?? null;
      if (
        candidates.length > 1 &&
        !(await confirmInApp({
          title: '指定店家只能選一家',
          description: '切換模式後會保留第一家候選餐廳。',
          confirmLabel: '繼續切換',
        }))
      )
        return;
      setPlace(selected);
      setCandidates([]);
    }
    if (next === 'swipe' && place !== null) {
      setCandidates((current) =>
        current.some((entry) => entry.id === place.id) ? current : [...current, place],
      );
      setPlace(null);
    }
    setMode(next);
  };

  const chooseSpot = (spot: MeetSpot) => {
    setMeet({ kind: 'spot', spotId: spot.id, label: spot.name, lat: spot.lat, lng: spot.lng });
  };

  return (
    <Page
      title="發起約飯"
      onBack={back}
      foot={
        <div className="bm-meal-submit">
          <Button
            variant="coral"
            full
            disabled={!canSubmit || create.isPending}
            onClick={() => void submit()}
          >
            揪起來
          </Button>
          <small>建立飯局後即可邀請好友</small>
        </div>
      }
    >
      <div className="bm-meal-steps" role="group" aria-label="飯局建立流程">
        <span data-step="current">
          <i>1</i>
          <small>建立飯局</small>
        </span>
        <b />
        <span data-step="next">
          <i>2</i>
          <small>餐廳投票</small>
        </span>
        <b />
        <span data-step="next">
          <i>3</i>
          <small>確認餐廳</small>
        </span>
      </div>
      <div className="card">
        <div className="q-h">
          <b>
            <Icon name="calendar" className="ic-s" /> 用餐時間
          </b>
        </div>
        <div className="bm-meal-time-picks">
          <button type="button" onClick={() => setDateOpen(true)}>
            <small>日期</small>
            <b>{selection.day === 0 ? '今天' : '明天'}</b>
            <Icon name="calendar" className="ic-s" />
          </button>
          <button type="button" onClick={() => setTimeOpen(true)}>
            <small>時間</small>
            <b>{mealTimeSummary(selection).split(' ').at(-1)}</b>
            <Icon name="clock" className="ic-s" />
          </button>
        </div>
      </div>

      <div className="card">
        <div className="q-h">
          <b>
            <Icon name="pin" className="ic-s" /> 集合地點
          </b>
          <button type="button" className="link" onClick={openMeetPicker}>
            更改地點
          </button>
        </div>
        {nearest.data === null || nearest.data === undefined ? (
          <div className="mini-map" aria-hidden="true" />
        ) : (
          <MiniMap
            center={{ lat: nearest.data.town.centerLat, lng: nearest.data.town.centerLng }}
            meet={meet}
            spots={spots}
            onPick={setMeet}
          />
        )}
        <button
          type="button"
          className="search bm-meal-search"
          style={{ height: SEARCH_HEIGHT, flex: 'none' }}
          onClick={openMeetPicker}
        >
          <Icon name="search" className="ic-s" />
          <span>搜尋地點或店家</span>
        </button>
        <div className="chips" data-one>
          {spots.slice(0, 3).map((spot) => (
            <Chip
              key={spot.id}
              sm
              selected={meet?.kind === 'spot' && meet.spotId === spot.id}
              onClick={() => chooseSpot(spot)}
            >
              {spot.name}
            </Chip>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="q-h">
          <b>
            <Icon name="bowl" className="ic-s" /> 用餐方式
          </b>
          <span className="ans">
            {mode === 'swipe' ? `已選 ${candidates.length} 家` : (place?.name ?? '尚未選店')}
          </span>
        </div>
        <Seg
          options={[
            { value: 'swipe', label: '共同選店' },
            { value: 'fixed', label: '指定店家' },
          ]}
          value={mode}
          onChange={(next) => {
            void chooseMode(next);
          }}
        />
        <div className="bm-meal-selected">
          {(mode === 'fixed' ? (place === null ? [] : [place]) : candidates).map((item) => (
            <div className="bm-meal-selected-item" key={item.id}>
              <span className="tx">
                <b>{item.name}</b>
              </span>
              {mode === 'swipe' ? (
                <button
                  type="button"
                  aria-label={`移除 ${item.name}`}
                  onClick={() =>
                    setCandidates((current) => current.filter((entry) => entry.id !== item.id))
                  }
                >
                  <Icon name="x" />
                </button>
              ) : (
                <button type="button" aria-label="移除指定店家" onClick={() => setPlace(null)}>
                  <Icon name="x" />
                </button>
              )}
            </div>
          ))}
        </div>
        <Button variant="line" full onClick={() => openPicker()}>
          <Icon name="plus" className="ic-s" />{' '}
          {mode === 'fixed' ? '搜尋指定店家' : '搜尋及新增餐廳'}
        </Button>
      </div>

      <div className="card">
        <div className="q-h">
          <b>{openToNearby ? '公開飯局' : '私人飯局'}</b>
        </div>
        <small className="muted">
          {openToNearby ? '附近同好也可瀏覽並申請加入' : '僅受邀好友可見，不公開給附近的人'}
        </small>
        <div className="bm-meal-open">
          <span>也開放給附近的人</span>
          <Toggle checked={openToNearby} onChange={setOpenToNearby} label="開放給附近的人" />
        </div>
        {openToNearby ? (
          <div className="rows bm-meal-rules">
            <div className="row">
              <span className="tx">
                <b>需要我同意</b>
                <small>有人想加入時先問你</small>
              </span>
              <Toggle
                checked={approvalRequired}
                onChange={setApprovalRequired}
                label="需要我同意"
              />
            </div>
            {genderIsFemale ? (
              <div className="row">
                <span className="tx">
                  <b>限女生</b>
                  <small>只有女生可以加入</small>
                </span>
                <Toggle checked={womenOnly} onChange={setWomenOnly} label="限女生" />
              </div>
            ) : null}
            {schoolVerified ? (
              <div className="row">
                <span className="tx">
                  <b>同校</b>
                  <small>只有同校的人可以加入</small>
                </span>
                <Toggle checked={sameSchoolOnly} onChange={setSameSchoolOnly} label="同校" />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
      {dateOpen ? (
        <Modal bot animUp>
          <div className="m-hd">
            <button className="rb" aria-label="關閉" onClick={() => setDateOpen(false)}>
              <Icon name="x" />
            </button>
            <div className="hd-t">選擇日期</div>
            <span />
          </div>
          <div className="chips" data-one>
            {['今天', '明天'].map((label, day) => (
              <Chip
                key={label}
                selected={selection.day === day}
                onClick={() => {
                  setTime((current) => ({ ...current, day: day as 0 | 1 }));
                  setDateOpen(false);
                }}
              >
                {label}
              </Chip>
            ))}
          </div>
        </Modal>
      ) : null}
      {timeOpen ? (
        <Modal bot animUp>
          <div className="m-hd">
            <button className="rb" aria-label="關閉" onClick={() => setTimeOpen(false)}>
              <Icon name="x" />
            </button>
            <div className="hd-t">選擇時間</div>
            <span />
          </div>
          <div className="bm-time-selects">
            <label>
              小時
              <select
                aria-label="小時"
                value={selection.hourIndex}
                onChange={(event) =>
                  setTime((current) => ({ ...current, hourIndex: Number(event.target.value) }))
                }
              >
                {MEAL_HOURS.map((hour, index) => (
                  <option key={hour} value={index}>
                    {String(hour).padStart(2, '0')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              分鐘
              <select
                aria-label="分鐘"
                value={selection.minuteIndex}
                onChange={(event) =>
                  setTime((current) => ({ ...current, minuteIndex: Number(event.target.value) }))
                }
              >
                {MEAL_MINUTES.map((minute, index) => (
                  <option key={minute} value={index}>
                    {String(minute).padStart(2, '0')}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Button variant="coral" full onClick={() => setTimeOpen(false)}>
            完成
          </Button>
        </Modal>
      ) : null}
    </Page>
  );
}
