import maplibregl from 'maplibre-gl';
import { Matrix4, Vector3 } from 'three';
import type { LatLng } from '@bitemap/shared';

/** Three's local axes are east, up, south. Subtract in double precision before instancing. */
export function localFrame(center: LatLng) {
  const origin = maplibregl.MercatorCoordinate.fromLngLat(center);
  const unit = origin.meterInMercatorCoordinateUnits();
  const matrix = new Matrix4()
    .makeBasis(new Vector3(unit, 0, 0), new Vector3(0, 0, unit), new Vector3(0, unit, 0))
    .setPosition(origin.x, origin.y, origin.z);
  return {
    matrix,
    project(point: LatLng) {
      const p = maplibregl.MercatorCoordinate.fromLngLat(point);
      return { x: (p.x - origin.x) / unit, z: (p.y - origin.y) / unit };
    },
  };
}

export type GroundPoint = { x: number; z: number };
