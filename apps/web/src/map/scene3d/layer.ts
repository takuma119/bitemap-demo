import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { Camera, Scene, WebGLRenderer } from 'three';
import type { MapPlace, MapTown } from '../MapContext';
import type { MapStyleMode } from '../styles';
import { DEFAULT_MAP_CENTER } from '../cameras';
import { localFrame } from './coordinates';
import { buildModels } from './models';
import { generateTrees, nearestRoadYaw, roadSegments } from './trees';

type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** At or below this zoom the toy stalls and trees are fully hidden. */
export const ZOOM_TOY_HIDE = 16.1;

/** At or above this zoom the toy stalls and trees are at full height. */
export const ZOOM_TOY_FULL = 16.9;

/**
 * Smooth scale for the 3D stalls and trees as the map zooms between 2D and
 * 3D: 0 at or below {@link ZOOM_TOY_HIDE}, 1 at or above
 * {@link ZOOM_TOY_FULL}, and a smoothstep in between.
 */
export function toyTownScaleForZoom(zoom: number): number {
  if (zoom <= ZOOM_TOY_HIDE) return 0;
  if (zoom >= ZOOM_TOY_FULL) return 1;
  const t = (zoom - ZOOM_TOY_HIDE) / (ZOOM_TOY_FULL - ZOOM_TOY_HIDE);
  return t * t * (3 - 2 * t);
}

/** At or below this pitch (degrees) the toy stalls and trees are fully hidden. */
export const PITCH_TOY_HIDE = 5;

/** At or above this pitch (degrees) the toy stalls and trees are at full height. */
export const PITCH_TOY_FULL = 22;

/**
 * Smooth scale for the 3D stalls and trees as the camera tilts between flat
 * 2D and tilted 3D: 0 at or below {@link PITCH_TOY_HIDE}, 1 at or above
 * {@link PITCH_TOY_FULL}, and a smoothstep in between.
 */
export function toyTownScaleForPitch(pitch: number): number {
  if (pitch <= PITCH_TOY_HIDE) return 0;
  if (pitch >= PITCH_TOY_FULL) return 1;
  const t = (pitch - PITCH_TOY_HIDE) / (PITCH_TOY_FULL - PITCH_TOY_HIDE);
  return t * t * (3 - 2 * t);
}

/**
 * Content signature of the places the 3D stalls are built from. A refetch
 * returns fresh objects, so reference equality alone would rebuild the whole
 * scene even when nothing the models use has changed.
 */
function placesSignatureOf(places: readonly MapPlace[]): string {
  const parts = places.map(
    (place) => `${place.id},${place.lat},${place.lng},${place.category},${place.open ? 1 : 0}`,
  );
  return `${places.length}|${parts.join(';')}`;
}

export class ToyTown3DLayer implements CustomLayerInterface {
  readonly id = 'bm-toy-town';
  readonly type = 'custom';
  readonly renderingMode = '3d';
  private map?: MapLibreMap;
  private renderer?: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new Camera();
  private models?: ReturnType<typeof buildModels>;
  private frame = localFrame(DEFAULT_MAP_CENTER);
  private town: MapTown | null = null;
  private places: readonly MapPlace[] = [];
  private placesSignature = placesSignatureOf([]);
  private mode: MapStyleMode = 'light';
  private visible = true;
  private dirty = true;

  onAdd(map: MapLibreMap, gl: GL) {
    // A full style replacement can discard a custom layer without calling onRemove.
    this.onRemove();
    this.map = map;
    this.renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
  }

  private invalidate() {
    this.dirty = true;
    if (this.visible) this.map?.triggerRepaint();
  }

  setTown(town: MapTown | null) {
    if (town === this.town) return;
    // A refetch returns a fresh town object; identical content needs no
    // new local frame and no rebuild.
    if (
      town !== null &&
      this.town !== null &&
      town.id === this.town.id &&
      town.centerLat === this.town.centerLat &&
      town.centerLng === this.town.centerLng &&
      town.radiusM === this.town.radiusM
    ) {
      return;
    }
    this.town = town;
    this.frame = localFrame(
      town ? { lat: town.centerLat, lng: town.centerLng } : DEFAULT_MAP_CENTER,
    );
    this.invalidate();
  }

  setPlaces(places: readonly MapPlace[]) {
    if (places === this.places) return;
    const signature = placesSignatureOf(places);
    if (signature === this.placesSignature) return;
    this.placesSignature = signature;
    this.places = places;
    this.invalidate();
  }

  setStyleMode(mode: MapStyleMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.invalidate();
  }

  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.map?.triggerRepaint();
  }

  render(_gl: GL, options: CustomRenderMethodInput) {
    if (!this.visible || !this.renderer || !this.map || this.map.getZoom() < 13.5) return;
    const pitch = typeof this.map.getPitch === 'function' ? this.map.getPitch() : PITCH_TOY_FULL;
    const scale = toyTownScaleForZoom(this.map.getZoom()) * toyTownScaleForPitch(pitch);
    if (scale <= 0.001) return;
    if (this.dirty) {
      this.clearModels();
      const roads = roadSegments(this.frame);
      const stalls = this.places.map((p) => {
        const point = this.frame.project(p);
        return { ...p, ...point, yaw: nearestRoadYaw(point, roads, p.id) };
      });
      const trees = this.town
        ? generateTrees(
            [this.town.centerLat, this.town.centerLng].join(','),
            this.town.radiusM,
            stalls,
            roads,
          )
        : [];
      this.models = buildModels(stalls, trees, this.mode);
      this.scene.add(this.models.group);
      this.dirty = false;
    }
    this.models?.group.scale.set(1, scale, 1);
    this.camera.projectionMatrix
      .fromArray(options.defaultProjectionData.mainMatrix)
      .multiply(this.frame.matrix);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  private clearModels() {
    if (!this.models) return;
    this.scene.remove(this.models.group);
    this.models.dispose();
    this.models = undefined;
  }

  onRemove() {
    this.clearModels();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.map = undefined;
    this.dirty = true;
  }
}
