/**
 * Unified ground-plane marker under the user's character (`.pal.me`): a
 * green ground ring with a direction pointer, both centred on the user's
 * lat/lng so they scale, tilt and move as one locked object in 2D and 3D.
 * The SVG art points straight up (0° = north), so
 * `marker.setRotation(heading)` turns the whole marker clockwise to the
 * exact compass bearing — the ring is rotationally symmetric, so rotating
 * it with the pointer is invisible. The marker mounts lazily on the first
 * visible update and stays mounted (ring only, pointer hidden by CSS)
 * while no finite heading is available; it unmounts only when the caller
 * stops marking it visible.
 */
import maplibregl from 'maplibre-gl';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One frame of heading state for {@link HeadingArrowController.update}. */
export interface HeadingArrowUpdate {
  lng: number;
  lat: number;
  heading: number | null;
  visible: boolean;
  is2D?: boolean;
}

/** Normalizes a compass heading to `[0, 360)`, avoiding `-0`. */
function normalizeHeading(deg: number): number {
  const normalized = deg % 360;
  if (normalized < 0) {
    const shifted = normalized + 360;
    // A tiny negative can round up to exactly 360; fold it back to 0.
    return shifted >= 360 ? 0 : shifted;
  }
  return normalized === 0 ? 0 : normalized;
}

/**
 * Builds the heading-arrow DOM: a 144×144 container holding one SVG with
 * two shapes centred on `(72, 72)` — the ground ring painted first
 * (behind) and the direction pointer painted second, pointing north —
 * which the `center` marker anchor aligns with the user's lat/lng.
 * Colours come from the `.bm-heading-ring` / `.bm-heading-pointer` CSS
 * tokens.
 */
export function createHeadingArrowElement(): HTMLDivElement {
  const element = document.createElement('div');
  element.className = 'bm-heading-arrow';
  element.dataset.testid = 'heading-arrow';
  element.setAttribute('aria-hidden', 'true');

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 144 144');
  svg.setAttribute('width', '144');
  svg.setAttribute('height', '144');
  svg.setAttribute('class', 'bm-heading-arrow-svg');

  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('class', 'bm-heading-ring');
  ring.setAttribute('cx', '72');
  ring.setAttribute('cy', '72');
  ring.setAttribute('r', '28');
  svg.appendChild(ring);

  const pointer = document.createElementNS(SVG_NS, 'path');
  pointer.setAttribute('class', 'bm-heading-pointer');
  pointer.setAttribute('d', 'M 72 17 L 85 36 Q 72 30.5 59 36 Z');
  svg.appendChild(pointer);

  element.appendChild(svg);
  return element;
}

/**
 * Owns the heading-arrow `maplibregl.Marker` for one map: created up front
 * but only added to the map while visible. A visible update without a
 * finite heading keeps the ground ring mounted (CSS hides the pointer
 * until `--has-heading` is present); only `visible: false` unmounts it,
 * so it never lingers under the character.
 */
export class HeadingArrowController {
  private readonly map: maplibregl.Map;
  private readonly element: HTMLDivElement;
  private readonly marker: maplibregl.Marker;
  private mounted = false;
  private destroyed = false;

  constructor(map: maplibregl.Map) {
    this.map = map;
    this.element = createHeadingArrowElement();
    this.marker = new maplibregl.Marker({
      element: this.element,
      anchor: 'center',
      rotationAlignment: 'map',
      pitchAlignment: 'map',
    });
  }

  update(state: HeadingArrowUpdate): void {
    if (this.destroyed) return;
    const { lng, lat, heading, visible } = state;
    if (!visible) {
      this.element.classList.remove('bm-heading-arrow--visible');
      this.element.classList.remove('bm-heading-arrow--has-heading');
      this.element.classList.remove('bm-heading-arrow--2d');
      delete this.element.dataset.heading;
      delete this.element.dataset.view;
      if (this.mounted) {
        this.marker.remove();
        this.mounted = false;
      }
      return;
    }
    const is2D = state.is2D === true;
    const hasHeading = heading !== null && Number.isFinite(heading);
    this.marker.setLngLat([lng, lat]);
    this.element.classList.add('bm-heading-arrow--visible');
    this.element.classList.toggle('bm-heading-arrow--2d', is2D);
    this.element.classList.toggle('bm-heading-arrow--has-heading', hasHeading);
    this.element.dataset.view = is2D ? '2d' : '3d';
    if (hasHeading) {
      const normalized = normalizeHeading(heading);
      this.marker.setRotation(normalized);
      this.element.dataset.heading = String(Math.round(normalized));
    } else {
      delete this.element.dataset.heading;
    }
    if (!this.mounted) {
      this.marker.addTo(this.map);
      this.mounted = true;
    }
  }

  getElement(): HTMLDivElement {
    return this.element;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.mounted) {
      this.marker.remove();
      this.mounted = false;
    }
  }
}
