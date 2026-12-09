/**
 * The map's social snapshot (`rules.md` §3): one `presence.snapshot` query
 * shared by the overlays and the 附近 N 人 pill. It runs only for onboarded,
 * signed-in users on map-home/map-away while the document is visible, polls at
 * `PRESENCE_SNAPSHOT_POLL_MS` and refetches (debounced) after a pan.
 */
import { PRESENCE_SNAPSHOT_POLL_MS, type Bbox, type PresenceSnapshotOutput } from '@bitemap/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useMemo, useState } from 'react';

import { useTRPC } from '../lib/trpc';
import type { MapTown, MapViewMode } from './MapContext';

/** A pan must settle this long before the snapshot is refetched. */
const BBOX_DEBOUNCE_MS = 400;

/** An all-zero placeholder used only while the query is disabled. */
const EMPTY_BBOX: Bbox = { west: 0, south: 0, east: 0, north: 0 };

function readBbox(map: MapLibreMap): Bbox {
  const bounds = map.getBounds();
  return {
    west: bounds.getWest(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    north: bounds.getNorth(),
  };
}

/** True when `inner` fits entirely inside `outer` (zooming in never escapes it). */
function containsBbox(outer: Bbox, inner: Bbox): boolean {
  return (
    inner.west >= outer.west &&
    inner.east <= outer.east &&
    inner.south >= outer.south &&
    inner.north <= outer.north
  );
}

/** True while the tab is visible; polling stops in a background tab. */
function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => {
    const onChange = (): void => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

export interface PresenceSnapshotOptions {
  map: MapLibreMap | null;
  mapReady: boolean;
  mode: MapViewMode;
  town: MapTown | null;
  /** Signed-in with a finished profile. */
  enabled: boolean;
}

/** The snapshot for the current view, or null while disabled/loading. */
export function usePresenceSnapshot({
  map,
  mapReady,
  mode,
  town,
  enabled,
}: PresenceSnapshotOptions): PresenceSnapshotOutput | null {
  const trpc = useTRPC();
  const documentVisible = useDocumentVisible();
  const active = enabled && documentVisible && mapReady && map !== null && mode !== 'night';
  const [bbox, setBbox] = useState<Bbox | null>(null);

  useEffect(() => {
    if (!active || map === null) return undefined;
    let timer: number | undefined;
    // Zooming in inside an already-fetched viewport needs no refetch: the
    // snapshot for the larger box already covers every person in view.
    const update = (): void => {
      const next = readBbox(map);
      setBbox((prev) => (prev !== null && containsBbox(prev, next) ? prev : next));
    };
    const onMoveEnd = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, BBOX_DEBOUNCE_MS);
    };
    update();
    map.on('moveend', onMoveEnd);
    return () => {
      window.clearTimeout(timer);
      map.off('moveend', onMoveEnd);
    };
  }, [active, map]);

  const townId = mode === 'away' ? town?.id : undefined;
  const input = useMemo(
    () => (bbox === null ? null : townId === undefined ? { bbox } : { bbox, townId }),
    [bbox, townId],
  );

  const query = useQuery({
    ...trpc.presence.snapshot.queryOptions(input ?? { bbox: EMPTY_BBOX }),
    enabled: active && input !== null,
    // A new bbox (pan/zoom-out) changes the query key; keep showing the
    // previous snapshot until the new one lands instead of blanking the map.
    placeholderData: keepPreviousData,
    refetchInterval: PRESENCE_SNAPSHOT_POLL_MS,
    refetchIntervalInBackground: false,
  });

  if (!active || input === null) return null;
  return query.data ?? null;
}
