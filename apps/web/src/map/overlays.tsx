/**
 * DOM overlay system (`architecture.md` §6): place labels, stall bubbles and
 * creature markers are `maplibregl.Marker`s positioned by lng/lat. Labels are
 * decluttered on `moveend` only (`rules.md` §16); creatures never participate
 * in the declutter and are never hidden by a label.
 */
import {
  creatureParts,
  declutterLabels,
  type ColourKey,
  type MapLabelCandidate,
} from '@bitemap/shared';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router';

import { useSession } from '../app/useSession';
import { useMapMe } from '../screens/map/useMapMe';
import { foodIconUrl } from '../ui/food';
import { useMapEngine, type MapPlace } from './MapContext';
import { DEFAULT_MAP_CENTER } from './cameras';

/** The anchors this overlay uses. */
type MarkerAnchor = 'bottom' | 'center';

const LABEL_HEIGHT = 30;
const BUBBLE_WIDTH = 150;
const BUBBLE_HEIGHT = 56;
const MAX_BUBBLES = 3;
const VIEWPORT_MARGIN = 60;
const GHOST_OFFSETS = [
  { dLng: 0.00045, dLat: -0.0003 },
  { dLng: -0.0005, dLat: 0.00025 },
  { dLng: 0.00015, dLat: 0.00055 },
] as const;
const GHOST_SPECIES = ['bun', 'pudding', 'tomato', 'corn'] as const;

let markerSerial = 0;

function estimateLabelWidth(name: string): number {
  let textWidth = 0;
  for (const char of name) {
    textWidth += char.charCodeAt(0) > 0x2e80 ? 13 : 7;
  }
  // padding (6 + 10) + icon (20) + gap (5) + optional dot (7 + 4)
  return 6 + 10 + 20 + 5 + 11 + textWidth;
}

function makeLabel(
  place: MapPlace,
  opts: { selected: boolean; onSelect: (id: string) => void },
): HTMLElement {
  const element = document.createElement('div');
  element.className = ['lbl', place.open ? '' : 'closed', opts.selected ? 'sel' : '']
    .filter(Boolean)
    .join(' ');
  element.dataset.placeId = place.id;
  element.addEventListener('click', () => opts.onSelect(place.id));
  const icon = document.createElement('img');
  icon.className = 'fi';
  icon.src = foodIconUrl(place.category);
  icon.alt = '';
  const name = document.createElement('span');
  name.textContent = place.name;
  element.append(icon, name);
  if (place.open) {
    const dot = document.createElement('i');
    dot.className = 'dot';
    element.append(dot);
  }
  return element;
}

function makeBubble(place: MapPlace): HTMLElement {
  const element = document.createElement('div');
  element.className = 'bubble';
  const title = document.createElement('b');
  title.textContent = place.name;
  const line = document.createElement('small');
  line.textContent = `${(place.score * 13 + 2).toFixed(0)} 人想約飯 · 12:30`;
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = '想約飯';
  element.append(title, line, tag);
  return element;
}

function creatureElement(
  species: string,
  size: number,
  opts: {
    state?: 'idle' | 'walk' | 'eat' | 'sleep' | 'hop';
    className?: string;
    name?: string;
    bob?: boolean;
    colour?: ColourKey;
  },
): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = ['pal', opts.className].filter(Boolean).join(' ');
  wrapper.style.width = `${size}px`;
  const parts = creatureParts(
    {
      species: species as Parameters<typeof creatureParts>[0]['species'],
      colour: opts.colour ?? 'orig',
      state: opts.state ?? 'idle',
      frame: 'visual',
    },
    `bmk${(markerSerial += 1)}`,
  );
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('viewBox', parts.viewBox);
  svg.setAttribute('class', `cr ${parts.rootClass}${opts.bob === true ? ' bm-bob' : ''}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.innerHTML = parts.inner;
  wrapper.append(svg);
  if (opts.name !== undefined) {
    const pill = document.createElement('span');
    pill.className = 'name-pill';
    pill.textContent = opts.name;
    wrapper.append(pill);
  }
  return wrapper;
}

function makePin(place: MapPlace): HTMLElement {
  const pin = document.createElement('span');
  pin.className = 'bm-pin';
  pin.title = place.name;
  return pin;
}

function makeAwayBubble(): HTMLElement {
  const element = document.createElement('span');
  element.className = 'aw-bub bm-away-bubble';
  element.textContent = '想吃拉麵・到 13:00・還差 2 人';
  return element;
}

/** Logic-only component: adds and removes MapLibre markers. */
export function MapOverlays(): null {
  const engine = useMapEngine();
  const map = engine?.map ?? null;
  const places = engine?.places ?? [];
  const mode = engine?.mode ?? 'home';
  const allPlaces = engine?.allPlaces ?? false;
  const fix = engine?.fix ?? null;
  const town = engine?.town ?? null;
  const mapReady = engine?.mapReady ?? false;
  const selectedPlaceId = engine?.selectedPlaceId ?? null;
  const selectPlace = engine?.selectPlace;

  // My real creature and name for the home and night markers; the ghosts stay
  // placeholders until Phase 3.
  const { session } = useSession();
  const me = useMapMe(session !== null && session.onboardingDone);
  const meSpecies = me?.species ?? 'bun';
  const meColour = me?.colour ?? 'orig';
  const meLabel = me?.displayName ?? '小晴';

  // Tapping a label selects it and opens the place screen; the `?id=` query is
  // the contract every place-opening screen uses.
  const navigate = useNavigate();
  const onSelect = useCallback(
    (id: string) => {
      selectPlace?.(id);
      void navigate(`/map-place?id=${encodeURIComponent(id)}`);
    },
    [selectPlace, navigate],
  );

  useEffect(() => {
    if (map === null || !mapReady) return undefined;
    let markers: maplibregl.Marker[] = [];
    let disposed = false;

    const clear = (): void => {
      for (const marker of markers) marker.remove();
      markers = [];
    };
    const add = (
      element: HTMLElement,
      lng: number,
      lat: number,
      anchor: MarkerAnchor = 'bottom',
    ): void => {
      markers.push(new maplibregl.Marker({ element, anchor }).setLngLat([lng, lat]).addTo(map));
    };

    const render = (): void => {
      if (disposed) return;
      clear();

      // Markers live in MapLibre's zero-height canvas container; measure the
      // map element itself for screen-space decluttering.
      const bounds = map.getContainer().getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;

      const center =
        mode === 'away' && town !== null
          ? { lng: town.centerLng, lat: town.centerLat }
          : fix !== null
            ? { lng: fix.lng, lat: fix.lat }
            : { ...DEFAULT_MAP_CENTER };

      if (mode === 'night') {
        const sleeping = creatureElement(meSpecies, 46, {
          state: 'sleep',
          name: `${meLabel} · Zz`,
          colour: meColour,
        });
        sleeping.dataset.lat = String(center.lat);
        sleeping.dataset.lng = String(center.lng);
        add(sleeping, center.lng, center.lat, 'bottom');
      } else if (mode === 'home') {
        GHOST_OFFSETS.forEach((offset, index) => {
          add(
            creatureElement(GHOST_SPECIES[index % GHOST_SPECIES.length] ?? 'bun', 40, {
              className: 'shadow',
              bob: true,
            }),
            center.lng + offset.dLng,
            center.lat + offset.dLat,
            'bottom',
          );
        });
        add(
          creatureElement('taro', 46, { className: 'shadow', name: '阿哲' }),
          center.lng + 0.00052,
          center.lat + 0.0002,
          'bottom',
        );
        const meElement = creatureElement(meSpecies, 60, { className: 'me', colour: meColour });
        // The e2e location tests read the marker's ground truth from the DOM.
        meElement.dataset.lat = String(center.lat);
        meElement.dataset.lng = String(center.lng);
        add(meElement, center.lng, center.lat, 'bottom');
      }

      if (mode === 'away') {
        add(makeAwayBubble(), center.lng - 0.0004, center.lat + 0.0003, 'center');
      }

      const projected = places
        .map((place) => {
          const point = map.project([place.lng, place.lat]);
          return { place, x: point.x, y: point.y };
        })
        .filter(
          ({ x, y }) =>
            x > -VIEWPORT_MARGIN &&
            x < bounds.width + VIEWPORT_MARGIN &&
            y > -VIEWPORT_MARGIN &&
            y < bounds.height + VIEWPORT_MARGIN,
        );

      if (allPlaces) {
        for (const { place } of projected) add(makePin(place), place.lng, place.lat, 'center');
        return;
      }

      // Per `screens.md` map-home, a stall bubble means "open table" or
      // "friend's meal today". That data does not reach the client yet, so the
      // optional field is absent and nothing bubbles; WP2.4/Phase 4 will fill
      // it in without touching the rendering below.
      const bubblePlaces =
        mode === 'home'
          ? projected.filter(({ place }) => place.hasOpenTable === true).slice(0, MAX_BUBBLES)
          : [];
      const bubbleIds = new Set(bubblePlaces.map(({ place }) => place.id));
      const bubbles = bubblePlaces.map(({ x, y }) => ({
        x: x - BUBBLE_WIDTH / 2,
        y: y - BUBBLE_HEIGHT,
        width: BUBBLE_WIDTH,
        height: BUBBLE_HEIGHT,
      }));

      const candidates: MapLabelCandidate[] = projected.map(({ place, x, y }) => {
        const width = estimateLabelWidth(place.name);
        return {
          id: place.id,
          x: x - width / 2,
          y: y - LABEL_HEIGHT,
          width,
          height: LABEL_HEIGHT,
          selected: place.id === selectedPlaceId,
          open: place.open,
          score: place.score,
          hasBubble: bubbleIds.has(place.id),
        };
      });

      let placed = declutterLabels(candidates, bubbles);
      // The selected label is never dropped, even when a bubble covers it.
      const selected = candidates.find((candidate) => candidate.selected === true);
      if (selected !== undefined && !placed.some((candidate) => candidate.id === selected.id)) {
        placed = [selected, ...placed];
      }
      for (const candidate of placed) {
        const entry = projected.find(({ place }) => place.id === candidate.id);
        if (entry === undefined) continue;
        add(
          makeLabel(entry.place, {
            selected: entry.place.id === selectedPlaceId,
            onSelect,
          }),
          entry.place.lng,
          entry.place.lat,
          'bottom',
        );
      }
      for (const { place } of bubblePlaces) {
        add(makeBubble(place), place.lng, place.lat, 'bottom');
      }
    };

    map.on('moveend', render);
    map.on('resize', render);
    render();
    return () => {
      disposed = true;
      map.off('moveend', render);
      map.off('resize', render);
      clear();
    };
  }, [
    map,
    mapReady,
    places,
    mode,
    allPlaces,
    fix,
    town,
    selectedPlaceId,
    onSelect,
    meSpecies,
    meColour,
    meLabel,
  ]);

  return null;
}
