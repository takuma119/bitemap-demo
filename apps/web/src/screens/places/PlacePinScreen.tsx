/**
 * 調整位置 (`rules.md` §21.2): the map overlay that moves a place by at most
 * 50 m. A ring marks the original point; 確定 returns the new point to
 * place-edit through navigation state, and nothing is sent until 儲存.
 */
import { EDIT_POSITION_MAX_M, destination, haversineM } from '@bitemap/shared';
import type { LatLng } from '@bitemap/shared';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { CAMERA_PRESETS, DEFAULT_MAP_CENTER, prefersReducedMotion } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Icon } from '../../ui';
import { readLatLngParam } from './query';

interface Ring {
  x: number;
  y: number;
  radius: number;
}

export function PlacePinScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const engine = useMapEngine();
  const id = new URLSearchParams(location.search).get('id');
  const [original] = useState<LatLng>(
    () => readLatLngParam(location.search) ?? { ...DEFAULT_MAP_CENTER },
  );
  const [position, setPosition] = useState<LatLng>(original);
  const [padBottom, setPadBottom] = useState(0);
  const [ring, setRing] = useState<Ring | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const flewRef = useRef(false);

  const map = engine?.map ?? null;
  const mapReady = engine?.mapReady ?? false;

  useEffect(() => {
    if (map === null || !mapReady || flewRef.current) return;
    flewRef.current = true;
    map.flyTo({
      center: [original.lng, original.lat],
      zoom: CAMERA_PRESETS.street.zoom,
      pitch: CAMERA_PRESETS.street.pitch,
      bearing: 0,
      duration: prefersReducedMotion() ? 0 : 650,
    });
  }, [map, mapReady, original]);

  // Track the pin's point and the 50 m ring around the original position.
  useEffect(() => {
    if (map === null) return undefined;
    const update = () => {
      const centre = map.getCenter();
      setPosition({ lat: centre.lat, lng: centre.lng });
      const projected = map.project([original.lng, original.lat]);
      const edge = destination(original, 90, EDIT_POSITION_MAX_M);
      const projectedEdge = map.project([edge.lng, edge.lat]);
      setRing({
        x: projected.x,
        y: projected.y,
        radius: Math.hypot(projectedEdge.x - projected.x, projectedEdge.y - projected.y),
      });
    };
    update();
    map.on('move', update);
    map.on('moveend', update);
    return () => {
      map.off('move', update);
      map.off('moveend', update);
    };
  }, [map, original]);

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

  const distance = haversineM(original, position);
  const tooFar = distance > EDIT_POSITION_MAX_M;

  const back = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else if (id !== null) {
      void navigate(`/place-edit?id=${encodeURIComponent(id)}`);
    } else {
      void navigate('/');
    }
  };

  const confirm = () => {
    if (tooFar || id === null) return;
    void navigate(`/place-edit?id=${encodeURIComponent(id)}`, {
      state: { lat: position.lat, lng: position.lng },
    });
  };

  return (
    <div className="bm-map-ui" data-map-view="home">
      <div className="fl" style={{ top: 54, left: 13 }}>
        <button type="button" className="rb" aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
      </div>

      {ring === null ? null : (
        <div
          className="bm-centre-ring"
          style={{
            left: ring.x,
            top: ring.y,
            width: ring.radius * 2,
            height: ring.radius * 2,
          }}
        />
      )}
      <div className="bm-centre-pin" style={{ top: `calc(50% - ${Math.round(padBottom / 2)}px)` }}>
        <Icon name="pin" className="ic-l" />
      </div>

      <div ref={sheetRef} className="sheet notab bm-pin-sheet" role="dialog" aria-label="調整位置">
        <span className="handle" />
        <div className="q-h">
          <b>調整位置</b>
          <span className="ans">{`${Math.round(distance)} 公尺`}</span>
        </div>
        <span className="muted">拖動地圖，把釘子移到店的位置；一次最多移動 50 公尺。</span>
        {tooFar ? <span className="bm-error">一次最多移動 50 公尺</span> : null}
        <button type="button" className="b coral full" disabled={tooFar} onClick={confirm}>
          確定
        </button>
      </div>
    </div>
  );
}
