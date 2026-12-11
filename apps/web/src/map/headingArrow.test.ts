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

  it('draws the 144x144 SVG centred on (72, 72), pointing north', () => {
    const element = createHeadingArrowElement();
    const svg = element.querySelector('svg.bm-heading-arrow-svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 144 144');
    expect(svg?.getAttribute('width')).toBe('144');
    expect(svg?.getAttribute('height')).toBe('144');

    const beam = element.querySelector('.bm-heading-beam');
    expect(beam?.tagName.toLowerCase()).toBe('path');
    expect(beam?.getAttribute('d')).toBe('M 72 72 L 39.14 19.42 A 62 62 0 0 1 104.86 19.42 Z');
    expect(beam?.getAttribute('fill')).toBe('url(#bm-heading-beam-grad)');

    const pointer = element.querySelector('.bm-heading-pointer');
    expect(pointer?.tagName.toLowerCase()).toBe('path');
    expect(pointer?.getAttribute('d')).toBe('M 72 17 L 85 36 Q 72 30.5 59 36 Z');

    // The beam sits behind the pointer in paint order.
    const paths = element.querySelectorAll('svg path');
    expect(paths[0]).toBe(beam);
    expect(paths[1]).toBe(pointer);
  });

  it('defines the beam gradient fading from the leaf token to transparent', () => {
    const element = createHeadingArrowElement();
    const gradient = element.querySelector('radialGradient');
    expect(gradient?.getAttribute('id')).toBe('bm-heading-beam-grad');
    expect(gradient?.getAttribute('cx')).toBe('72');
    expect(gradient?.getAttribute('cy')).toBe('72');
    expect(gradient?.getAttribute('r')).toBe('62');
    expect(gradient?.getAttribute('gradientUnits')).toBe('userSpaceOnUse');

    const stops = [...element.querySelectorAll('stop')];
    expect(stops.map((stop) => stop.getAttribute('offset'))).toEqual(['0%', '65%', '100%']);
    expect(stops.map((stop) => stop.getAttribute('stop-opacity'))).toEqual(['0.36', '0.15', '0']);
    for (const stop of stops) {
      expect(stop.getAttribute('stop-color')).toBe('var(--bm-heading-beam-color)');
    }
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

  it('does not mount when the heading is null', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(0);
    expect(marker.removeCalls).toBe(0);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(controller.getElement().dataset.heading).toBeUndefined();
  });

  it('does not mount when not visible, even with a heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(0);
    expect(marker.removeCalls).toBe(0);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(controller.getElement().dataset.heading).toBeUndefined();
  });

  it('mounts, positions, rotates and reveals on the first visible heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121.5, lat: 25.05, heading: 90, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toEqual([fakeMap]);
    expect(marker.lngLat).toEqual([121.5, 25.05]);
    expect(marker.rotation).toBe(90);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(true);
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

  it('unmounts and clears state when the heading becomes null, once only', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    const marker = onlyMarker();
    expect(marker.removeCalls).toBe(1);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(controller.getElement().dataset.heading).toBeUndefined();

    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    expect(marker.removeCalls).toBe(1);
  });

  it('unmounts when visibility drops, even with a heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: 90, visible: false });
    const marker = onlyMarker();
    expect(marker.removeCalls).toBe(1);
    expect(marker.addToCalls).toHaveLength(1);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(controller.getElement().dataset.heading).toBeUndefined();
  });

  it('treats non-finite headings as no heading', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: Number.NaN, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(0);

    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    expect(marker.addToCalls).toHaveLength(1);

    controller.update({ lng: 121, lat: 25, heading: Number.POSITIVE_INFINITY, visible: true });
    expect(marker.removeCalls).toBe(1);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(controller.getElement().dataset.heading).toBeUndefined();
  });

  it('remounts cleanly after being hidden', () => {
    const controller = new HeadingArrowController(fakeMap);
    controller.update({ lng: 121, lat: 25, heading: 90, visible: true });
    controller.update({ lng: 121, lat: 25, heading: null, visible: true });
    controller.update({ lng: 121.2, lat: 25.2, heading: 270, visible: true });
    const marker = onlyMarker();
    expect(marker.addToCalls).toHaveLength(2);
    expect(marker.removeCalls).toBe(1);
    expect(marker.lngLat).toEqual([121.2, 25.2]);
    expect(marker.rotation).toBe(270);
    expect(controller.getElement().classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(controller.getElement().dataset.heading).toBe('270');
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
