import { useMapEngine } from '../../map/MapContext';

/**
 * 「附近 N 人」 (§3.5), read from the one shared `presence.snapshot` query the
 * map engine owns. Zero while signed out, on map-night or before the first
 * response — also what a lone signed-in user sees.
 */
export function useNearbyPeopleCount(): number {
  const engine = useMapEngine();
  return engine?.presence?.nearbyCount ?? 0;
}
