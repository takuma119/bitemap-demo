/**
 * 隱私區域：家 (WP3.2): pick the centre of the 300 m home zone on the shared
 * map. The circle is a DOM overlay projected from metres-per-pixel at the
 * centre latitude, so it tracks pan and zoom without a second WebGL context.
 */
import { HOME_ZONE_RADIUS_M, destination } from '@bitemap/shared';
import type { LatLng } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { DEFAULT_MAP_CENTER, HOME_ZONE_ZOOM, prefersReducedMotion } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { useTRPC } from '../../lib/trpc';
import { Icon } from '../../ui';

interface Ring {
  x: number;
  y: number;
  radius: number;
}

export function HomeZoneScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const engine = useMapEngine();
  const map = engine?.map ?? null;
  const mapReady = engine?.mapReady ?? false;

  const [ring, setRing] = useState<Ring | null>(null);
  const [padBottom, setPadBottom] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const flewRef = useRef(false);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data != null;
  const privacy = useQuery({ ...trpc.me.privacy.queryOptions(), retry: false, enabled: signedIn });

  const savedZone: LatLng | null = privacy.data?.homeZone ?? null;
  const fix = engine?.fix ?? null;
  const town = engine?.town ?? null;

  // Keep the circle above the card: pad the map by the sheet's top edge. This
  // runs before the opening fly so `setPadding` cannot interrupt it.
  useEffect(() => {
    if (map === null) return undefined;
    // `setPadding` calls `jumpTo`, which stops any running camera animation,
    // so only push a changed padding (the first ResizeObserver callback
    // repeats the mount value and must not cut the opening fly short).
    let last = -1;
    const update = () => {
      const top = sheetRef.current?.getBoundingClientRect().top ?? window.innerHeight;
      const bottom = Math.max(0, Math.round(window.innerHeight - top));
      setPadBottom(bottom);
      if (bottom === last) return;
      last = bottom;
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
      last = -1;
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    };
  }, [map]);

  // Start at the saved zone, else my fix, else the town centre. Wait for the
  // session and privacy query so a saved zone always wins over the fix.
  useEffect(() => {
    if (map === null || !mapReady || flewRef.current) return;
    if (session.data === undefined) return;
    if (signedIn && !privacy.isFetched) return;

    const centre: LatLng =
      savedZone ??
      (fix !== null
        ? { lat: fix.lat, lng: fix.lng }
        : town !== null
          ? { lat: town.centerLat, lng: town.centerLng }
          : { ...DEFAULT_MAP_CENTER });

    flewRef.current = true;
    // The host resizes the map and re-applies its padding right after this
    // screen mounts (both stop a running camera animation), so fly next tick.
    const timer = window.setTimeout(() => {
      map.flyTo({
        center: [centre.lng, centre.lat],
        zoom: HOME_ZONE_ZOOM,
        pitch: 0,
        bearing: 0,
        duration: prefersReducedMotion() ? 0 : 650,
      });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [map, mapReady, session.data, signedIn, privacy.isFetched, savedZone, fix, town]);

  // Project the 300 m circle from the map's own metres-per-pixel at its centre.
  useEffect(() => {
    if (map === null) return undefined;
    const update = () => {
      const centre = map.getCenter();
      const point = map.project([centre.lng, centre.lat]);
      const edge = destination({ lat: centre.lat, lng: centre.lng }, 0, HOME_ZONE_RADIUS_M);
      const projectedEdge = map.project([edge.lng, edge.lat]);
      setRing({
        x: point.x,
        y: point.y,
        radius: Math.hypot(projectedEdge.x - point.x, projectedEdge.y - point.y),
      });
    };
    update();
    map.on('move', update);
    map.on('moveend', update);
    return () => {
      map.off('move', update);
      map.off('moveend', update);
    };
  }, [map]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.me.privacy.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
    void queryClient.invalidateQueries({ queryKey: [['presence', 'snapshot']] });
  };

  const setHomeZone = useMutation(
    trpc.me.setHomeZone.mutationOptions({
      onSuccess: (_data, variables) => {
        refresh();
        void navigate('/visibility', {
          state: { toast: variables.zone === null ? '已清除隱私區域' : '已設定隱私區域' },
        });
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  const back = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/visibility');
    }
  };

  const save = () => {
    if (map === null) return;
    const centre = map.getCenter();
    setHomeZone.mutate({ zone: { lat: centre.lat, lng: centre.lng } });
  };

  const clear = () => setHomeZone.mutate({ zone: null });

  return (
    <div className="bm-map-ui" data-map-view="home">
      <div className="fl" style={{ top: 54, left: 13 }}>
        <button type="button" className="rb" aria-label="返回" onClick={back}>
          <Icon name="back" />
        </button>
      </div>

      {ring === null ? null : (
        <div
          className="bm-centre-ring bm-home-zone-ring"
          style={{
            left: ring.x,
            top: ring.y,
            width: ring.radius * 2,
            height: ring.radius * 2,
          }}
        />
      )}
      <div
        className="bm-centre-pin bm-home-zone-pin"
        style={{ top: `calc(50% - ${Math.round(padBottom / 2)}px)` }}
      >
        <Icon name="home" className="ic-l" />
      </div>

      <div ref={sheetRef} className="sheet bm-pin-sheet" role="dialog" aria-label="隱私區域：家">
        <span className="handle" />
        <b style={{ fontSize: 17 }}>隱私區域：家</b>
        <span className="muted">
          圈內 {HOME_ZONE_RADIUS_M}{' '}
          公尺：陌生人看不到你，好友也看不到你在哪。精確分享只會顯示『在隱私區域』
        </span>
        <button
          type="button"
          className="b coral full"
          disabled={setHomeZone.isPending || map === null}
          onClick={save}
        >
          設在這裡
        </button>
        {savedZone === null ? null : (
          <button type="button" className="b line" disabled={setHomeZone.isPending} onClick={clear}>
            清除
          </button>
        )}
        {message === null ? null : <span className="bm-error">{message}</span>}
      </div>
    </div>
  );
}
