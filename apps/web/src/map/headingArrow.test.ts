import type { Map as MapLibreMap } from 'maplibre-gl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createHeadingArrowElement, HeadingArrowController } from './headingArrow';

interface FakeMarker {
  element: HTMLElement;
  anchor: string | undefined;
  rotationAlignment: string | undefined;
  pitchAlignment: string | undefined;
  lngLat: [number, number] | undefined;
  rotation: number | undefined;
  addToCalls: unknown[];
  removeCalls: number;
}

const { markerInstances } = vi.hoisted(() => ({ markerInstances: [] as FakeMarker[] }));

vi.mock('maplibre-gl', () => {
  class MockMarker implements FakeMarker {
    element: HTMLElement;
    anchor: string | undefined;
    rotationAlignment: string | undefined;
    pitchAlignment: string | undefined;
    lngLat: [number, number] | undefined;
    rotation: number | undefined;
    addToCalls: unknown[] = [];
    removeCalls = 0;

    constructor(opts: {
      element: HTMLElement;
      anchor?: string;
      rotationAlignment?: string;
      pitchAlignment?: string;
    }) {
      this.element = opts.element;
      this.anchor = opts.anchor;
      this.rotationAlignment = opts.rotationAlignment;
      this.pitchAlignment = opts.pitchAlignment;
      markerInstances.push(this);
    }

    setLngLat(lngLat: [number, number]): this {
      this.lngLat = lngLat;
      return this;
    }

    setRotation(rotation: number): this {
      this.rotation = rotation;
      return this;
    }

    addTo(map: unknown): this {
      this.addToCalls.push(map);
      return this;
    }

    remove(): this {
      this.removeCalls += 1;
      return this;
    }

    getElement(): HTMLElement {
      return this.element;
    }
  }
  return { default: { Marker: MockMarker } };
});

const fakeMap = {} as unknown as MapLibreMap;

function onlyMarker(): FakeMarker {
  expect(markerInstances).toHaveLength(1);
  return markerInstances[0]!;
}

beforeEach(() => {
  markerInstances.length = 0;
});

describe('createHeadingArrowElement', () => {
  it('creates the hidden container with the heading-arrow test id', () => {
    const element = createHeadingArrowElement();
    expect(element.tagName).toBe('DIV');
    expect(element.classList.contains('bm-heading-arrow')).toBe(true);
    expect(element.dataset.testid).toBe('heading-arrow');
    expect(element.getAttribute('data-testid')).toBe('heading-arrow');
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(false);
  });

  it('draws the 144x144 SVG with the ground ring and the pointer, no beam', () => {
    const element = createHeadingArrowElement();
    const svg = element.querySelector('svg.bm-heading-arrow-svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 144 144');
    expect(svg?.getAttribute('width')).toBe('144');
    expect(svg?.getAttribute('height')).toBe('144');

    const ring = element.querySelector('circle.bm-heading-ring');
    expect(ring?.tagName.toLowerCase()).toBe('circle');
    expect(ring?.getAttribute('cx')).toBe('72');
    expect(ring?.getAttribute('cy')).toBe('72');
    expect(ring?.getAttribute('r')).toBe('28');

    const pointer = element.querySelector('.bm-heading-pointer');
    expect(pointer?.tagName.toLowerCase()).toBe('path');
    expect(pointer?.getAttribute('d')).toBe('M 72 17 L 85 36 Q 72 30.5 59 36 Z');

    expect(element.querySelector('.bm-heading-beam')).toBeNull();
    expect(element.querySelector('radialGradient')).toBeNull();

    // Only the ring and the pointer are rendered, ring painted first.
    const circles = element.querySelectorAll('svg circle');
    expect(circles).toHaveLength(1);
    expect(circles[0]).toBe(ring);
    const paths = element.querySelectorAll('svg path');
    expect(paths).toHaveLength(1);
    expect(paths[0]).toBe(pointer);
    expect(svg?.firstElementChild).toBe(ring);
    expect(svg?.lastElementChild).toBe(pointer);
  });
});

describe('HeadingArrowController', () => {
  it('constructs the marker centred and map-aligned without mounting it', () => {
    const controller = new HeadingArrowController(fakeMap);
    const marker = onlyMarker();
    expect(marker.anchor).toBe('center');
    expect(marker.rotationAlignment).toBe('map');
    expect(marker.pitchAlignment).toBe('map');
    expect(marker.element).toBe(controller.getElement());
    expect(marker.addToCalls).toHaveLength(0);
    expect(controller.getElement().dataset.testid).toBe('heading-arrow');
  });

  it('mounts the ground ring without a heading when visible and heading is null', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toEqual([fakeMap]);
    expect(marker.removeCalls).toBe(0);
    expect(marker.lngLat).toEqual([121, 25]);
    expect(marker.rotation).toBeUndefined();
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.view).toBe('3d');
    expect(element.dataset.heading).toBeUndefined();
  });

  it('does not mount when not visible, even with a heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(0);
    expect(marker.removeCalls).toBe(0);
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.heading).toBeUndefined();
    expect(element.dataset.view).toBeUndefined();
  });

  it('mounts, positions, rotates and reveals on the first visible heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121.5, lat: 25.05, heading: 90, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toEqual([fakeMap]);
    expect(marker.lngLat).toEqual([121.5, 25.05]);
    expect(marker.rotation).toBe(90);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(controller.getElement().classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(controller.getElement().dataset.heading).toBe('90');
  });

  it('moves and re-rotates on later updates without re-adding to the map', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121.1, lat: 25.1, heading: 180, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(1);
    expect(marker.lngLat).toEqual([121.1, 25.1]);
    expect(marker.rotation).toBe(180);
    expect(controller.getElement().dataset.heading).toBe('180');
  });

  it('rounds data-heading to the nearest degree but rotates by the exact heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 45.6, visible: true });
    const marker = onlyMarker();
    expect(marker.rotation).toBe(45.6);
    expect(controller.getElement().dataset.heading).toBe('46');
  });

  it('normalizes headings into [0, 360)', () => {
    const controller = new HeadingArrowController(fakeMap);
    const marker = onlyMarker();

    controller.update({ lng: 121, lat: 25, heading: -10, visible: true });
    expect(marker.rotation).toBe(350);
    expect(controller.getElement().dataset.heading).toBe('350');

    controller.update({ lng: 121, lat: 25, heading: 370, visible: true });
    expect(marker.rotation).toBe(10);
    expect(controller.getElement().dataset.heading).toBe('10');

    controller.update({ lng: 121, lat: 25, heading: 360, visible: true });
    expect(marker.rotation).toBe(0);
    expect(controller.getElement().dataset.heading).toBe('0');

    controller.update({ lng: 121, lat: 25, heading: -360, visible: true });
    expect(marker.rotation).toBe(0);
    expect(Object.is(marker.rotation, -0)).toBe(false);
    expect(controller.getElement().dataset.heading).toBe('0');
  });

  it('keeps the ground ring mounted when the heading becomes null, once only', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    const marker = onlyMarker();
    expect(marker.removeCalls).toBe(0);
    expect(marker.addToCalls).toHaveLength(1);
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.view).toBe('3d');
    expect(element.dataset.heading).toBeUndefined();

    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    expect(marker.removeCalls).toBe(0);
    expect(marker.addToCalls).toHaveLength(1);
  });

  it('unmounts when visibility drops, even with a heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false });
    const marker = onlyMarker();
    expect(marker.removeCalls).toBe(1);
    expect(marker.addToCalls).toHaveLength(1);
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.heading).toBeUndefined();
    expect(element.dataset.view).toBeUndefined();
  });

  it('treats non-finite headings as no heading but keeps the ground ring', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: Number.NaN, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(1);
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.heading).toBeUndefined();

    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    expect(marker.addToCalls).toHaveLength(1);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(element.dataset.heading).toBe('90');

    controller.update({ lng: 121, lat: 25, heading: Number.POSITIVE_INFINITY, visible: true });
    expect(marker.removeCalls).toBe(0);
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.dataset.heading).toBeUndefined();
  });

  it('remounts cleanly after being hidden', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false });
    controller.update({ lng: 121.2, lat: 25.2, heading: 270, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(2);
    expect(marker.removeCalls).toBe(1);
    expect(marker.lngLat).toEqual([121.2, 25.2]);
    expect(marker.rotation).toBe(270);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(controller.getElement().classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(controller.getElement().dataset.heading).toBe('270');
  });

  it('marks 2D view with the 2d class and data-view when is2D is true', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(true);
    expect(element.dataset.view).toBe('2d');
    expect(element.dataset.heading).toBe('90');
  });

  it('marks 3D view without the 2d class when is2D is false', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: false });
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(element.dataset.view).toBe('3d');
  });

  it('defaults to 3D view when is2D is omitted', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(element.dataset.view).toBe('3d');
  });

  it('toggles the 2d class and data-view as is2D changes', () => {
    const controller = new HeadingArrowController(fakeMap);
    const element = controller.getElement();
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(true);
    expect(element.dataset.view).toBe('2d');

    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: false });
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(element.dataset.view).toBe('3d');

    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(element.dataset.view).toBe('3d');

    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(true);
    expect(element.dataset.view).toBe('2d');
  });

  it('clears the 2d class and data-view when hidden', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false, is2D: true });
    const marker = onlyMarker();
    const element = controller.getElement();
    expect(marker.removeCalls).toBe(1);
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(element.dataset.heading).toBeUndefined();
    expect(element.dataset.view).toBeUndefined();
  });

  it('keeps the ring and view but drops the heading when the heading becomes null', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    controller.update({ lng: 121, lat: 25, heading: null, visible: true, is2D: true });
    const marker = onlyMarker();
    const element = controller.getElement();
    expect(marker.removeCalls).toBe(0);
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(true);
    expect(element.dataset.view).toBe('2d');
    expect(element.dataset.heading).toBeUndefined();
  });

  it('keeps the ring and view but drops the heading for a non-finite heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true, is2D: true });
    controller.update({ lng: 121, lat: 25, heading: Number.NaN, visible: true, is2D: true });
    const element = controller.getElement();
    expect(element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(element.classList.contains('bm-heading-arrow--2d')).toBe(true);
    expect(element.dataset.view).toBe('2d');
    expect(element.dataset.heading).toBeUndefined();
  });

  it('destroy removes the marker once and ignores later updates', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.destroy();
    const marker = onlyMarker();
    expect(marker.removeCalls).toBe(1);

    controller.update({ lng: 121, lat: 25, heading: 180, visible: true });
    expect(marker.addToCalls).toHaveLength(1);
    expect(marker.rotation).toBe(90);

    controller.destroy();
    expect(marker.removeCalls).toBe(1);
  });

  it('destroy before ever mounting is a no-op', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.destroy();
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(0);
    expect(marker.removeCalls).toBe(0);
  });
});
