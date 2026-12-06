/**
 * Long-press on map-home (`rules.md` §21.1, `screens.md` §1): a held single
 * pointer (or a desktop contextmenu) drops a pin and offers 「在這裡新增店家」.
 * Dragging or zooming cancels; tapping elsewhere dismisses.
 */
import { LONG_PRESS_MOVE_PX, LONG_PRESS_MS } from '@bitemap/shared';
import maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../ui';
import { useMapEngine } from '../../map/MapContext';

interface PinPoint {
  lat: number;
  lng: number;
  x: number;
  y: number;
}

export function MapLongPress() {
  const navigate = useNavigate();
  const engine = useMapEngine();
  const [pin, setPin] = useState<PinPoint | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const map = engine?.map ?? null;
    if (map === null) return undefined;
    const container = map.getContainer();
    let timer: number | undefined;
    let start: { x: number; y: number; pointerId: number } | null = null;

    const cancel = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      start = null;
    };

    const localPoint = (event: PointerEvent): { x: number; y: number } => {
      const rect = container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (!event.isPrimary || start !== null) return;
      const point = localPoint(event);
      start = { ...point, pointerId: event.pointerId };
      timer = window.setTimeout(() => {
        timer = undefined;
        if (start === null) return;
        const lngLat = map.unproject([start.x, start.y]);
        setPin({ lat: lngLat.lat, lng: lngLat.lng, x: start.x, y: start.y });
      }, LONG_PRESS_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (start === null || event.pointerId !== start.pointerId) return;
      const point = localPoint(event);
      if (Math.hypot(point.x - start.x, point.y - start.y) > LONG_PRESS_MOVE_PX) cancel();
    };

    const onMapGesture = () => {
      cancel();
      setPin(null);
    };

    const onContextMenu = (event: maplibregl.MapMouseEvent) => {
      event.preventDefault();
      const point = { x: event.point.x, y: event.point.y };
      setPin({ lat: event.lngLat.lat, lng: event.lngLat.lng, ...point });
    };

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', cancel);
    container.addEventListener('pointercancel', cancel);
    map.on('movestart', onMapGesture);
    map.on('zoomstart', onMapGesture);
    map.on('contextmenu', onContextMenu);

    return () => {
      cancel();
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', cancel);
      container.removeEventListener('pointercancel', cancel);
      map.off('movestart', onMapGesture);
      map.off('zoomstart', onMapGesture);
      map.off('contextmenu', onContextMenu);
    };
  }, [engine?.map]);

  // Tapping anywhere but the pill dismisses the pin.
  useEffect(() => {
    if (pin === null) return undefined;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (pillRef.current !== null && target !== null && pillRef.current.contains(target)) return;
      setPin(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [pin]);

  if (pin === null) return null;

  return (
    <div className="bm-longpin" style={{ left: pin.x, top: pin.y }}>
      <span className="bm-longpin-pin">
        <Icon name="pin" className="ic-l" />
      </span>
      <div ref={pillRef}>
        <button
          type="button"
          className="pill coral"
          onClick={() => {
            const lat = pin.lat.toFixed(6);
            const lng = pin.lng.toFixed(6);
            setPin(null);
            void navigate(`/place-new?lat=${lat}&lng=${lng}`);
          }}
        >
          在這裡新增店家
        </button>
      </div>
    </div>
  );
}
