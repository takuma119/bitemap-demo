/** URL helpers shared by the contribution screens. */
import { latLng } from '@bitemap/shared';
import type { LatLng } from '@bitemap/shared';

/** `?lat=&lng=` as a validated point, or null when absent/invalid. */
export function readLatLngParam(search: string): LatLng | null {
  const params = new URLSearchParams(search);
  const lat = params.get('lat');
  const lng = params.get('lng');
  if (lat === null || lng === null) return null;
  const parsed = latLng.safeParse({ lat: Number(lat), lng: Number(lng) });
  return parsed.success ? parsed.data : null;
}
