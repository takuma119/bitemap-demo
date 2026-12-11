/**
 * Ground-aligned heading arrow under the user's character (`.pal.me`): a
 * subtle view-cone beam plus a direction pointer on the ground plane,
 * rotated with the compass/gyro heading. The SVG art points straight up
 * (0° = north), so `marker.setRotation(heading)` turns it clockwise to the
 * exact compass bearing. The marker mounts lazily on the first visible
 * update and unmounts as soon as the heading is gone.
 */
import maplibregl from 'maplibre-gl';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One frame of heading state for {@link HeadingArrowController.update}. */
export interface HeadingArrowUpdate {
  lng: number;
  lat: number;
  heading: number | null;
  visible: boolean;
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
 * Builds the heading-arrow DOM: a 144×144 container holding one SVG whose
 * beam (behind) and pointer (front) both point north from the centre
 * `(72, 72)`, which the `center` marker anchor aligns with the user's
 * lat/lng. Pointer colours come from the `.bm-heading-pointer` CSS tokens.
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

  const defs = document.createElementNS(SVG_NS, 'defs');
  const gradient = document.createElementNS(SVG_NS, 'radialGradient');
  gradient.setAttribute('id', 'bm-heading-beam-grad');
  gradient.setAttribute('cx', '72');
  gradient.setAttribute('cy', '72');
  gradient.setAttribute('r', '62');
  gradient.setAttribute('gradientUnits', 'userSpaceOnUse');

  const stops: Array<readonly [offset: string, opacity: string]> = [
    ['0%', '0.36'],
    ['65%', '0.15'],
    ['100%', '0'],
  ];
  for (const [offset, opacity] of stops) {
    const stop = document.createElementNS(SVG_NS, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', 'var(--bm-heading-beam-color)');
    stop.setAttribute('stop-opacity', opacity);
    // `var()` is not resolved in presentation attributes, so the inline
    // style carries the same colour for the ones that do apply it.
    stop.setAttribute('style', 'stop-color: var(--bm-heading-beam-color)');
    gradient.appendChild(stop);
  }
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const beam = document.createElementNS(SVG_NS, 'path');
  beam.setAttribute('class', 'bm-heading-beam');
  beam.setAttribute('d', 'M 72 72 L 39.14 19.42 A 62 62 0 0 1 104.86 19.42 Z');
  beam.setAttribute('fill', 'url(#bm-heading-beam-grad)');
  svg.appendChild(beam);

  const pointer = document.createElementNS(SVG_NS, 'path');
  pointer.setAttribute('class', 'bm-heading-pointer');
  pointer.setAttribute('d', 'M 72 17 L 85 36 Q 72 30.5 59 36 Z');
  svg.appendChild(pointer);

  element.appendChild(svg);
  return element;
}

/**
 * Owns the heading-arrow `maplibregl.Marker` for one map: created up front
 * but only added to the map while a finite heading is visible. Hidden or
 * heading-less updates unmount it, so it never lingers under the character.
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
    if (!visible || heading === null || !Number.isFinite(heading)) {
      this.element.classList.remove('bm-heading-arrow--visible');
      delete this.element.dataset.heading;
      if (this.mounted) {
        this.marker.remove();
        this.mounted = false;
      }
      return;
    }
    const normalized = normalizeHeading(heading);
    this.marker.setLngLat([lng, lat]);
    this.marker.setRotation(normalized);
    this.element.classList.add('bm-heading-arrow--visible');
    this.element.dataset.heading = String(Math.round(normalized));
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
