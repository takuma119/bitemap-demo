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
import { Button, Chip, Creature, Icon, Page, Seg, Toggle, Wheel, foodIconUrl } from '../../ui';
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
  const [place] = useState<MealDraftPlace | null>(initial?.place ?? null);
  const [invitees, setInvitees] = useState<string[]>(initial?.inviteUserIds ?? []);
  const [lineInvite, setLineInvite] = useState(initial?.lineInvite === true);
  const [openToNearby, setOpenToNearby] = useState(initial?.openToNearby === true);
  const [approvalRequired, setApprovalRequired] = useState(initial?.approvalRequired !== false);
  const [womenOnly, setWomenOnly] = useState(initial?.womenOnly === true);
  const [sameSchoolOnly, setSameSchoolOnly] = useState(initial?.sameSchoolOnly === true);
  const [toast, setToast] = useState<string | null>(null);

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
  const friends = useQuery({
    ...trpc.friends.list.queryOptions(),
    enabled: onboarded,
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
    (invitees.length > 0 || openToNearby || lineInvite) &&
    (mode === 'swipe' || place !== null);

  const draftOf = (): MealDraft => ({
    time: selection,
    meet,
    mode,
    place,
    inviteUserIds: invitees,
    lineInvite,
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
      inviteUserIds: invitees,
      lineInvite,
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
    invitees,
    lineInvite,
    openToNearby,
    approvalRequired,
    womenOnly,
    sameSchoolOnly,
    onboarded,
  ]);

  const openPicker = () => {
    writeMealDraft(draftOf());
    void navigate('/place-picker');
  };

  const create = useMutation(
    trpc.meals.create.mutationOptions({
      onError: (error) => setToast(error.message || '建立失敗，請再試一次'),
    }),
  );
  const createLink = useMutation(trpc.meals.createInviteLink.mutationOptions());

  const submit = async () => {
    if (!canSubmit || meet === null || create.isPending) return;
    const meetInput = isMeetSpot(meet) ?? { lat: meet.lat, lng: meet.lng, label: meet.label };
    try {
      const created = await create.mutateAsync({
        meetAt,
        meet: meetInput,
        mode,
        ...(mode === 'fixed' && place !== null ? { placeId: place.id } : {}),
        foodKeys: [],
        budgetMax: null,
        inviteUserIds: invitees,
        openToNearby,
        approvalRequired: openToNearby ? approvalRequired : false,
        womenOnly: openToNearby && genderIsFemale ? womenOnly : false,
        sameSchoolOnly: openToNearby && schoolVerified ? sameSchoolOnly : false,
        capacity: MEAL_DEFAULT_CAPACITY,
      });
      if (lineInvite) {
        await createLink.mutateAsync({ id: created.id });
      }
      clearMealDraft();
      void navigate(`/meal?id=${encodeURIComponent(created.id)}${lineInvite ? '&share=1' : ''}`);
    } catch {
      /* the mutation's onError shows the toast */
    }
  };

  const toggleInvitee = (userId: string) => {
    setInvitees((current) =>
      current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId],
    );
  };

  const chooseMode = (next: 'swipe' | 'fixed') => {
    setMode(next);
    if (next === 'fixed' && place === null) openPicker();
  };

  const chooseSpot = (spot: MeetSpot) => {
    setMeet({ kind: 'spot', spotId: spot.id, label: spot.name, lat: spot.lat, lng: spot.lng });
  };

  return (
    <Page
      title="發起約飯"
      onBack={back}
      foot={
        <Button
          variant="coral"
          full
          disabled={!canSubmit || create.isPending}
          onClick={() => void submit()}
        >
          揪起來
        </Button>
      }
    >
      <div className="card">
        <div className="q-h">
          <b>幾點？</b>
          <span className="ans">{mealTimeSummary(selection)}</span>
        </div>
        <Wheel
          id="wh-t"
          columns={[
            { items: ['今天', '明天'], width: 90 },
            { items: MEAL_HOURS.map(String), width: 64 },
            { items: MEAL_MINUTES.map((minute) => String(minute).padStart(2, '0')), width: 64 },
          ]}
          separators={['', ':']}
          value={[selection.day, selection.hourIndex, selection.minuteIndex]}
          onChange={(next) => {
            setTime({
              day: next[0] === 1 ? 1 : 0,
              hourIndex: next[1] ?? 0,
              minuteIndex: next[2] ?? 0,
            });
          }}
        />
      </div>

      <div className="card">
        <div className="q-h">
          <b>在哪集合？</b>
          <span className="ans">{meet?.label ?? '—'}</span>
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
          onClick={openPicker}
        >
          <Icon name="search" className="ic-s" />
          <span>{place === null ? '搜尋地點或店家' : place.name}</span>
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
          <Chip sm onClick={openPicker}>
            <img className="fi" src={foodIconUrl('ramen')} alt="" />
            選一家店
          </Chip>
        </div>
      </div>

      <div className="card">
        <div className="q-h">
          <b>吃什麼？</b>
          <span className="ans">{mode === 'swipe' ? '一起滑' : (place?.name ?? '已經選好店')}</span>
        </div>
        <Seg
          options={[
            { value: 'swipe', label: '一起滑' },
            { value: 'fixed', label: '已經選好店' },
          ]}
          value={mode}
          onChange={chooseMode}
        />
      </div>

      <div className="card">
        <div className="q-h">
          <b>跟誰？</b>
          <span className="ans">{`${invitees.length} 人`}</span>
        </div>
        <div className="whos">
          {(friends.data?.items ?? []).map((friend) => {
            const selected = invitees.includes(friend.userId);
            return (
              <button
                key={friend.userId}
                type="button"
                className={`who${selected ? ' on' : ''}`}
                aria-pressed={selected}
                onClick={() => toggleInvitee(friend.userId)}
              >
                <span className="who-f">
                  <span className="who-in">
                    <Creature
                      species={friend.species}
                      colour={friend.colour}
                      hat={friend.hat}
                      acc={friend.acc}
                      size={58}
                    />
                  </span>
                  <i className="ck">
                    <Icon name="check" className="ic-s" />
                  </i>
                </span>
                {friend.displayName}
              </button>
            );
          })}
          <button
            type="button"
            className={`who${lineInvite ? ' on' : ''}`}
            aria-pressed={lineInvite}
            onClick={() => setLineInvite((current) => !current)}
          >
            <span className="who-f line">
              <span style={{ color: '#06C755' }}>
                <Icon name="link" className="ic-l" />
              </span>
            </span>
            LINE 邀請
          </button>
        </div>
        <div className="hr" />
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
    </Page>
  );
}
