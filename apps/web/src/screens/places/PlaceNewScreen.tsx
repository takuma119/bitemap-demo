/**
 * 新增店家 (`rules.md` §21.1, `screens.md` §7): a map overlay with a centre pin
 * and v5 question cards. The map flies to the long-pressed point (or my fix),
 * panning moves the pin, and duplicates ask 「是這家嗎？」 before forcing.
 */
import { CUISINES, PLACE_NAME_MAX_CHARS, PLACE_NOTE_MAX_CHARS, haversineM } from '@bitemap/shared';
import type {
  CuisineKey,
  DuplicateCandidate,
  LatLng,
  PlaceCreateInput,
  WeeklyHours,
} from '@bitemap/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { CAMERA_PRESETS, DEFAULT_MAP_CENTER, prefersReducedMotion } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Chip, Field, Icon, Tile, foodIconUrl } from '../../ui';
import { cuisineZh } from '../map/browse';
import { HoursEditor } from './HoursEditor';
import { hoursSummary } from './hoursRows';
import { contribErrorMessage } from './errors';
import { PRICE_BANDS, rangeOf, type PriceBandKey } from './priceBands';
import { readLatLngParam } from './query';

export function PlaceNewScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const engine = useMapEngine();

  const [name, setName] = useState(() => {
    const value = new URLSearchParams(location.search).get('name') ?? '';
    return value.slice(0, PLACE_NAME_MAX_CHARS);
  });
  const [category, setCategory] = useState<CuisineKey | null>(null);
  const [priceBand, setPriceBand] = useState<PriceBandKey | null>(null);
  const [hours, setHours] = useState<WeeklyHours>(null);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [note, setNote] = useState('');
  // The URL point wins; otherwise fall back to my fix, then the town centre.
  // Keeping the fallback derived avoids a synchronous setState in an effect.
  const [manualPosition, setManualPosition] = useState<LatLng | null>(() =>
    readLatLngParam(location.search),
  );
  const fallbackPosition: LatLng =
    engine === null
      ? { ...DEFAULT_MAP_CENTER }
      : engine.fix !== null
        ? { lat: engine.fix.lat, lng: engine.fix.lng }
        : engine.town !== null
          ? { lat: engine.town.centerLat, lng: engine.town.centerLng }
          : { ...DEFAULT_MAP_CENTER };
  const position: LatLng = manualPosition ?? fallbackPosition;
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [padBottom, setPadBottom] = useState(0);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const flewRef = useRef(false);

  const map = engine?.map ?? null;
  const mapReady = engine?.mapReady ?? false;

  // Fly once to the street camera over the starting point.
  useEffect(() => {
    if (map === null || !mapReady || flewRef.current) return;
    flewRef.current = true;
    map.flyTo({
      center: [position.lng, position.lat],
      zoom: CAMERA_PRESETS.street.zoom,
      pitch: CAMERA_PRESETS.street.pitch,
      bearing: 0,
      duration: prefersReducedMotion() ? 0 : 650,
    });
  }, [map, mapReady, position]);

  // Track the padded viewport centre; panning updates the pin's position.
  useEffect(() => {
    if (map === null) return undefined;
    const onMoveEnd = () => {
      const centre = map.getCenter();
      setManualPosition({ lat: centre.lat, lng: centre.lng });
    };
    map.on('moveend', onMoveEnd);
    return () => {
      map.off('moveend', onMoveEnd);
    };
  }, [map]);

  // Pad the map above the sheet (and restore it on unmount).
  useEffect(() => {
    if (map === null) return undefined;
    const update = () => {
      const height = sheetRef.current?.getBoundingClientRect().height ?? 0;
      const bottom = Math.round(height);
      setPadBottom(bottom);
      map.setPadding({ top: 0, bottom, left: 0, right: 0 });
    };
    update();
    const observer =
      typeof ResizeObserver !== 'undefined' && sheetRef.current !== null
        ? new ResizeObserver(update)
        : null;
    if (sheetRef.current !== null) observer?.observe(sheetRef.current);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    };
  }, [map]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const town = engine?.town ?? null;
  const townDetail = useQuery({
    ...trpc.towns.get.queryOptions({ id: town?.id ?? '' }),
    enabled: town !== null,
    retry: false,
  });
  const nearestSpot = useMemo(() => {
    const spots = townDetail.data?.spots ?? [];
    if (spots.length === 0) return town?.short ?? '這裡';
    let best = spots[0];
    if (best === undefined) return town?.short ?? '這裡';
    let bestM = haversineM(position, { lat: best.lat, lng: best.lng });
    for (const spot of spots.slice(1)) {
      const distance = haversineM(position, { lat: spot.lat, lng: spot.lng });
      if (distance < bestM) {
        best = spot;
        bestM = distance;
      }
    }
    return best.name;
  }, [townDetail.data, position, town]);

  const create = useMutation(trpc.places.create.mutationOptions());
  const canSubmit = name.trim().length > 0 && category !== null;

  const submit = (force = false) => {
    if (!canSubmit || category === null) return;
    const range = priceBand === null ? null : rangeOf(priceBand);
    const input: PlaceCreateInput = {
      name: name.trim(),
      category,
      lat: position.lat,
      lng: position.lng,
      ...(range === null ? {} : { priceMin: range.min }),
      ...(range === null || range.max === undefined ? {} : { priceMax: range.max }),
      hours: hours === null ? null : hours.map((interval) => ({ ...interval })),
      ...(note.trim() === '' ? {} : { note: note.trim() }),
      ...(force ? { force: true } : {}),
    };
    create.mutate(input, {
      onSuccess: (data) => {
        if (data.kind === 'created') {
          void navigate(`/map-place?id=${encodeURIComponent(data.id)}`);
          return;
        }
        setDuplicates(data.duplicates);
      },
      onError: (error) => setToast(contribErrorMessage(error)),
    });
  };

  const back = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/');
    }
  };

  return (
    <div className="bm-map-ui" data-map-view="home">
      <div className="fl" style={{ top: 54, left: 13 }}>
        <button type="button" className="rb" aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
      </div>
      <div className="bm-centre-pin" style={{ top: `calc(50% - ${Math.round(padBottom / 2)}px)` }}>
        <Icon name="pin" className="ic-l" />
      </div>

      <div ref={sheetRef} className="sheet notab bm-form-sheet" role="dialog" aria-label="新增店家">
        <span className="handle" />
        <div className="bm-form-hd">
          <h2 className="big-t" style={{ fontSize: 24 }}>
            新增店家
          </h2>
          <button type="button" className="rb" aria-label="關閉" onClick={back}>
            <Icon name="x" />
          </button>
        </div>

        <div className="card">
          <div className="q-h">
            <b>店名</b>
            <span className="ans">{`${name.length}/${PLACE_NAME_MAX_CHARS}`}</span>
          </div>
          <Field
            id="pn-name"
            placeholder="例：阿嬤的麵店"
            maxLength={PLACE_NAME_MAX_CHARS}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="card">
          <div className="q-h">
            <b>吃什麼</b>
            <span className="ans">{category === null ? '選一個' : cuisineZh(category)}</span>
          </div>
          <div className="chips">
            {CUISINES.map((entry) => (
              <Chip
                key={entry.key}
                selected={category === entry.key}
                onClick={() => setCategory(entry.key)}
              >
                <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
                {entry.zh}
              </Chip>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="q-h">
            <b>在哪裡</b>
            <span className="ans">{`${nearestSpot}附近`}</span>
          </div>
          <button
            type="button"
            className="link u"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setToast('拖動地圖，把中心的釘子移到店的位置')}
          >
            移動地圖調整位置
          </button>
        </div>

        <div className="card">
          <div className="q-h">
            <b>價位</b>
            <span className="ans">
              {priceBand === null
                ? '選填'
                : (PRICE_BANDS.find((band) => band.key === priceBand)?.label ?? '')}
            </span>
          </div>
          <div className="chips">
            {PRICE_BANDS.map((band) => (
              <Chip
                key={band.key}
                selected={priceBand === band.key}
                onClick={() => setPriceBand(priceBand === band.key ? null : band.key)}
              >
                {band.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="q-h">
            <b>營業時間</b>
            <button type="button" className="link u" onClick={() => setHoursOpen((open) => !open)}>
              {hoursOpen ? '收合' : '設定'}
            </button>
          </div>
          <span className="muted">{hoursSummary(hours)}</span>
          {hoursOpen ? <HoursEditor hours={hours} onChange={setHours} /> : null}
        </div>

        <div className="card">
          <div className="q-h">
            <b>一句介紹</b>
            <span className="ans">{`${note.length}/${PLACE_NOTE_MAX_CHARS}`}</span>
          </div>
          <Field
            id="pn-note"
            placeholder="為什麼推薦？（選填）"
            maxLength={PLACE_NOTE_MAX_CHARS}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        <button
          type="button"
          className="b coral full"
          disabled={!canSubmit || create.isPending}
          onClick={() => submit(false)}
        >
          新增
        </button>
      </div>

      {duplicates === null ? null : (
        <>
          <div className="scrim" onClick={() => setDuplicates(null)} />
          <div className="modal bot bm-dup" role="dialog" aria-label="是這家嗎？">
            <h2 className="big-t" style={{ fontSize: 22 }}>
              是這家嗎？
            </h2>
            <div className="rows flat">
              {duplicates.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  className="row"
                  onClick={() => void navigate(`/map-place?id=${encodeURIComponent(candidate.id)}`)}
                >
                  <Tile cuisine={candidate.category} iconSize={30} />
                  <span className="tx">
                    <b>{candidate.name}</b>
                    <small>{`${cuisineZh(candidate.category)} · ${Math.round(candidate.distanceM)} 公尺`}</small>
                  </span>
                  <Icon name="chev" className="faint" />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="b line full"
              disabled={create.isPending}
              onClick={() => submit(true)}
            >
              都不是，新增這家
            </button>
          </div>
        </>
      )}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
