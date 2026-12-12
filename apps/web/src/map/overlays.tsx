/**
 * DOM overlay system (`architecture.md` §6): place labels, stall bubbles and
 * creature markers are `maplibregl.Marker`s positioned by lng/lat. Labels are
 * decluttered on `moveend` only (`rules.md` §16); creatures never participate
 * in the declutter and are never hidden by a label. Both layers persist
 * across camera moves (MapLibre repositions markers itself): people markers
 * reconcile on data change, place markers reconcile their decluttered
 * desired set on `moveend`/`resize`/`pitchend` without recreating markers
 * whose key and signature are unchanged.
 */
import {
  CUISINES,
  creatureParts,
  declutterLabels,
  formatHHMM,
  haversineM,
  taipeiMinute,
  type AccKey,
  type AwayIntent,
  type ColourKey,
  type CreatureFacing,
  type CuisineKey,
  type FoodKey,
  type FriendPin,
  type Ghost,
  type HatKey,
  type MapLabelCandidate,
  type PreciseVisible,
  type ZoneCount,
} from '@bitemap/shared';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../app/useSession';
import { useTRPCClient } from '../lib/trpc';
import { useMapMe } from '../screens/map/useMapMe';
import { useMyIntent } from '../screens/map/useMyIntent';
import { useActiveMealPlaces, type PlaceMealGroup } from '../screens/meals/useActiveMealPlaces';
import { foodIconUrl } from '../ui/food';
import { shortestAngleDelta } from './compass';
import { useMapFilters } from './filters';
import { GHOSTS_CHANGED_EVENT, readShowGhosts } from './ghost-layer';
import { HeadingArrowController } from './headingArrow';
import { useMapEngine, type MapPlace } from './MapContext';
import { DEFAULT_MAP_CENTER } from './cameras';
import { useNavState } from './navState';
import { useLivePreciseShares, useMapVisible, usePreciseShares } from './usePreciseShares';

/** The anchors this overlay uses. */
type MarkerAnchor = 'bottom' | 'center';

/** One live people marker kept across renders, keyed by a stable person id. */
interface PeopleMarkerEntry {
  marker: maplibregl.Marker;
  sig: string;
  element: HTMLElement;
  offset?: [number, number];
}

/** What one people marker should show after the next reconciliation. */
interface PeopleMarkerWant {
  /** Everything that decides the marker's look; position is not part of it. */
  sig: string;
  lng: number;
  lat: number;
  anchor: MarkerAnchor;
  offset?: [number, number];
  /** Ground truth (`data-lat`/`data-lng`/…) refreshed in place on reuse. */
  dataset?: Readonly<Record<string, string>>;
  create: () => HTMLElement;
}

/** The people markers currently on one map instance. */
interface PeopleMarkerStore {
  map: maplibregl.Map | null;
  entries: Map<string, PeopleMarkerEntry>;
}

function clearPeopleMarkers(store: PeopleMarkerStore): void {
  for (const entry of store.entries.values()) entry.marker.remove();
  store.entries.clear();
  store.map = null;
}

/**
 * Reconciles the live people markers against `desired`: markers whose key
 * vanished are removed, markers whose signature is unchanged only move
 * (`setLngLat`), and only a changed signature replaces the DOM element. The
 * camera never triggers this — MapLibre repositions markers itself.
 */
function reconcilePeopleMarkers(
  store: PeopleMarkerStore,
  map: maplibregl.Map,
  desired: ReadonlyMap<string, PeopleMarkerWant>,
): void {
  if (store.map !== map) clearPeopleMarkers(store);
  store.map = map;
  for (const [key, entry] of store.entries) {
    if (!desired.has(key)) {
      entry.marker.remove();
      store.entries.delete(key);
    }
  }
  for (const [key, want] of desired) {
    const existing = store.entries.get(key);
    if (existing !== undefined && existing.sig === want.sig) {
      existing.marker.setLngLat([want.lng, want.lat]);
      if (!sameOffset(existing.offset, want.offset)) {
        existing.marker.setOffset(want.offset ?? [0, 0]);
        existing.offset = want.offset !== undefined ? [...want.offset] : undefined;
      }
      if (want.dataset !== undefined) {
        for (const [name, value] of Object.entries(want.dataset)) {
          existing.element.dataset[name] = value;
        }
      }
      continue;
    }
    existing?.marker.remove();
    const element = want.create();
    const marker = new maplibregl.Marker({
      element,
      anchor: want.anchor,
      ...(want.offset !== undefined ? { offset: want.offset } : {}),
    })
      .setLngLat([want.lng, want.lat])
      .addTo(map);
    store.entries.set(key, {
      marker,
      sig: want.sig,
      element,
      offset: want.offset !== undefined ? [...want.offset] : undefined,
    });
  }
}

/** One live place marker kept across renders, keyed by place id (or `bubble:<id>`). */
interface PlaceMarkerEntry {
  marker: maplibregl.Marker;
  /** Everything that decides the marker's look; position and lift are not part of it. */
  sig: string;
  lng: number;
  lat: number;
  offset: [number, number] | undefined;
}

/** What one place marker should show after the next reconciliation. */
interface PlaceMarkerWant {
  sig: string;
  lng: number;
  lat: number;
  anchor: MarkerAnchor;
  offset?: [number, number];
  create: () => HTMLElement;
}

/** The place markers currently on one map instance. */
interface PlaceMarkerStore {
  map: maplibregl.Map | null;
  entries: Map<string, PlaceMarkerEntry>;
}

function clearPlaceMarkers(store: PlaceMarkerStore): void {
  for (const entry of store.entries.values()) entry.marker.remove();
  store.entries.clear();
  store.map = null;
}

function sameOffset(a: [number, number] | undefined, b: [number, number] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Reconciles the live place markers against `desired`: markers whose key
 * vanished are removed, and markers whose signature is unchanged keep their
 * marker and DOM node untouched (no teardown, no entrance animation replay)
 * — only `setLngLat`/`setOffset` when the position or lift actually changed.
 * Only a new key or a changed signature creates a new marker.
 */
function reconcilePlaceMarkers(
  store: PlaceMarkerStore,
  map: maplibregl.Map,
  desired: ReadonlyMap<string, PlaceMarkerWant>,
): void {
  if (store.map !== map) clearPlaceMarkers(store);
  store.map = map;
  for (const [key, entry] of store.entries) {
    if (!desired.has(key)) {
      entry.marker.remove();
      store.entries.delete(key);
    }
  }
  for (const [key, want] of desired) {
    const existing = store.entries.get(key);
    if (existing !== undefined && existing.sig === want.sig) {
      if (existing.lng !== want.lng || existing.lat !== want.lat) {
        existing.marker.setLngLat([want.lng, want.lat]);
        existing.lng = want.lng;
        existing.lat = want.lat;
      }
      if (!sameOffset(existing.offset, want.offset)) {
        existing.marker.setOffset(want.offset ?? [0, 0]);
        existing.offset = want.offset !== undefined ? [...want.offset] : undefined;
      }
      continue;
    }
    existing?.marker.remove();
    const element = want.create();
    const marker = new maplibregl.Marker({
      element,
      anchor: want.anchor,
      ...(want.offset !== undefined ? { offset: want.offset } : {}),
    })
      .setLngLat([want.lng, want.lat])
      .addTo(map);
    store.entries.set(key, {
      marker,
      sig: want.sig,
      lng: want.lng,
      lat: want.lat,
      offset: want.offset !== undefined ? [...want.offset] : undefined,
    });
  }
}

const LABEL_HEIGHT = 26;

/** Size (px) of my own creature marker (`me`): deliberately larger than the 60 px pin it replaced. */
export const ME_MARKER_SIZE = 72;
/** Size (px) of my own creature marker in flat 2D view. */
export const ME_MARKER_2D_SIZE = 72;
/**
 * Body-centre vertical offset (px) for the 3D `me` marker: `creatureParts(..., frame: 'visual')`
 * centres the viewBox on the full rig bounds including headroom/flame above the head, so the
 * geometric box centre sits near the character's eyes; shifting up 12px aligns the character's
 * actual body centre with the heading arrow's origin at [lng, lat].
 */
export const ME_MARKER_3D_OFFSET: readonly [number, number] = [0, -12];
/** Body-centre vertical offset (px) for the 2D `me` marker; see {@link ME_MARKER_3D_OFFSET}. */
export const ME_MARKER_2D_OFFSET: readonly [number, number] = [0, -12];

/**
 * Whether my creature shows its front or its back. `rel` is the absolute
 * angle between the map bearing and my heading: 0° points away from the
 * camera (up-screen, back view), 180° toward it (down-screen, front view).
 * A 85°..95° hysteresis band around the side view keeps the facing from
 * flickering while the gyro reports near 90°. While navigating, the back
 * view always wins; without a heading, the front view is the default.
 */
export function resolveCharacterFacing(
  heading: number | null,
  mapBearing: number,
  isNavigating: boolean,
  previous: CreatureFacing = 'front',
): CreatureFacing {
  if (isNavigating) return 'back';
  if (heading === null || !Number.isFinite(heading)) return 'front';
  const rel = Math.abs(shortestAngleDelta(mapBearing, heading));
  if (previous === 'front') return rel < 85 ? 'back' : 'front';
  return rel > 95 ? 'front' : 'back';
}

/**
 * How far (px) a place label floats above its 3D stall, by zoom: 20 px up to
 * the browse range, rising to 60 px at street zoom and clamped at 64 px.
 */
export function labelLiftPx(zoom: number): number {
  if (zoom <= 15.5) return 20;
  if (zoom <= 18.2) return 20 + ((zoom - 15.5) / 2.7) * 20;
  if (zoom <= 19.6) return 40 + ((zoom - 18.2) / 1.4) * 20;
  return 64;
}

/** Below this zoom the map is a flat 2D overview: category pins, not 3D clouds. */
export const ZOOM_2D_PINS = 16.6;
/** Below this zoom only the selected place and a few landmarks keep names. */
export const ZOOM_2D_DOTS_ONLY = 15.2;

export function is2DMapZoom(zoom: number): boolean {
  return zoom < ZOOM_2D_PINS;
}

/** Below this pitch (degrees) the map shows flat 2D pins instead of 3D labels. */
export const PITCH_2D_THRESHOLD = 15;

/**
 * Whether the map currently shows the flat 2D pin view. Driven by pitch
 * only: a flat map (pitch below {@link PITCH_2D_THRESHOLD}) renders 2D
 * Google-style pins at any zoom, and a tilted map renders the 3D stall
 * clouds even when zoomed far out.
 */
export function is2DMapView(_zoom: number, pitch: number): boolean {
  return pitch < PITCH_2D_THRESHOLD;
}

/**
 * A place category as carried by `MapPlace.category` (a cuisine key string).
 * Stall data may also carry `hotpot`/`latenight`/`japanese`/`korean`.
 */
export type PlaceCategory = string;

/** Pin colour per category, matching the 3D stall awning accents. */
export function pinColorForCategory(category: PlaceCategory): string {
  switch (category) {
    case 'noodles':
    case 'ramen':
    case 'hotpot':
    case 'snack':
      return '#E5583B';
    case 'drink':
    case 'coffee':
    case 'dessert':
      return '#2D9A82';
    case 'bento':
    case 'breakfast':
    case 'latenight':
      return '#E8A838';
    default:
      return '#3A8D5C';
  }
}

const PIN2D_LABEL_HEIGHT = 24;
const PIN2D_DOT_RADIUS = 11;
/** Pin-only dots keep this far (px) from every already-placed pin. */
const PIN2D_MIN_SPACING_PX = 18;
const PIN2D_NEAR_MAX_DOTS = 40;
const PIN2D_FAR_MAX_NAMED = 4;
const PIN2D_FAR_MAX_DOTS = 45;

const BUBBLE_WIDTH = 150;
const BUBBLE_HEIGHT = 56;
/** Approximate meal-bubble card box, only used as a declutter obstacle. */
const MEAL_BUBBLE_WIDTH = 180;
const MEAL_BUBBLE_HEIGHT = 96;
const MAX_BUBBLES = 3;
const VIEWPORT_MARGIN = 60;
/**
 * A lifted label must intersect the viewport by more than this inset (px):
 * fully-inside was too strict (it hid partly-visible edge labels), while a
 * sliver thinner than this is not reliably clickable in Playwright.
 */
const LABEL_VIEWPORT_INSET = 4;
/** Never render more than this many strangers, even on a busy view. */
const MAX_GHOSTS = 40;
/** v5's `strangersSay` timing: first at 1.4 s, then every 6.5 s, shown 3.2 s. */
const SAY_FIRST_DELAY_MS = 1_400;
const SAY_INTERVAL_MS = 6_500;
const SAY_SHOW_MS = 3_200;

/** The zh label for a food key; `any` has no cuisine. */
function foodZh(foodKey: FoodKey): string {
  return CUISINES.find((cuisine) => cuisine.key === foodKey)?.zh ?? '';
}

/** 想吃{food}・到 {HH:MM}; 隨便 has no food, so it asks for company instead. */
function intentLabel(intent: AwayIntent): string {
  if (intent.foodKey === 'any') return '想找人吃飯';
  return `想吃${foodZh(intent.foodKey)}・到 ${formatHHMM(taipeiMinute(intent.untilAt))}`;
}

/** map-away's aggregated bubble adds the missing seats. */
function awayBubbleLabel(intent: AwayIntent): string {
  if (intent.foodKey === 'any') return '想找人吃飯';
  return `${intentLabel(intent)}・還差 ${intent.seats} 人`;
}

/**
 * Whether a stranger ghost stays visible under cuisine filtering: with no
 * cuisine selected every ghost shows; while filtering, only ghosts wanting
 * a selected cuisine stay, so matching restaurants are easy to see.
 */
export function ghostMatchesCuisines(
  ghost: Pick<Ghost, 'intent'>,
  cuisines: readonly CuisineKey[],
): boolean {
  if (cuisines.length === 0) return true;
  const intent = ghost.intent;
  return intent !== null && intent.foodKey !== 'any' && cuisines.includes(intent.foodKey);
}

/**
 * Whether a friend's intent bubble stays visible under cuisine filtering:
 * friends keep their location pins either way, but a bubble naming another
 * cuisine is hidden while filtering. A 隨便 (any) intent always shows.
 */
export function friendIntentMatchesCuisines(
  intent: AwayIntent | null,
  cuisines: readonly CuisineKey[],
): boolean {
  if (intent === null) return false;
  if (cuisines.length === 0) return true;
  if (intent.foodKey === 'any') return true;
  return cuisines.includes(intent.foodKey);
}

let markerSerial = 0;

const IN_MEAL_LABEL = '有約飯進行中';
/** Compact badge text for a 2D pin in a single active meal. */
const IN_MEAL_BADGE_LABEL = '約飯中';
const IN_MEAL_BADGE_WIDTH = 48;

/** The compact meal badge on a 2D pin: one group, or a count of groups. */
function mealBadgeText(groups: readonly PlaceMealGroup[]): string {
  return groups.length >= 2 ? `${groups.length}組` : IN_MEAL_BADGE_LABEL;
}

function groupsForPlace(
  groupsByPlace: ReadonlyMap<string, PlaceMealGroup[]>,
  placeId: string,
): PlaceMealGroup[] {
  return groupsByPlace.get(placeId) ?? [];
}

function estimateLabelWidth(name: string, inMeal = false): number {
  let textWidth = 0;
  for (const char of name) {
    textWidth += char.charCodeAt(0) > 0x2e80 ? 13 : 7;
  }
  // padding (5 + 9) + icon (17) + gap (4) + optional dot (7 + 4) + optional meal badge
  return 5 + 9 + 17 + 4 + 11 + textWidth + (inMeal ? IN_MEAL_BADGE_WIDTH : 0);
}

function makeLabel(
  place: MapPlace,
  opts: {
    selected: boolean;
    inMeal?: boolean;
    mealLabel?: string;
    onSelect: (id: string) => void;
  },
): HTMLElement {
  const inMeal = opts.inMeal === true;
  const element = document.createElement('div');
  element.className = [
    'lbl',
    'bm-map-lbl',
    place.open ? '' : 'closed',
    opts.selected ? 'sel' : '',
    inMeal ? 'in-meal' : '',
  ]
    .filter(Boolean)
    .join(' ');
  element.dataset.placeId = place.id;
  if (inMeal) element.dataset.inMeal = '1';
  element.addEventListener('click', () => opts.onSelect(place.id));
  const icon = document.createElement('img');
  icon.className = 'fi';
  icon.src = foodIconUrl(place.category);
  icon.alt = '';
  const name = document.createElement('span');
  name.textContent = place.name;
  element.append(icon, name);
  if (inMeal) {
    const badge = document.createElement('span');
    badge.className = 'bm-map-meal-tag';
    badge.textContent = opts.mealLabel ?? IN_MEAL_LABEL;
    element.append(badge);
  } else if (place.open) {
    const dot = document.createElement('i');
    dot.className = 'dot';
    element.append(dot);
  }
  return element;
}

/**
 * A Google-style 2D pin: a coloured category badge with a haloed name, or a
 * compact pin-only dot when the place did not win a name slot. The entrance
 * animation runs on the inner wrapper, not this element: MapLibre positions
 * the marker element with an inline `transform`, which a root-level transform
 * animation would override.
 */
export function make2DPin(
  place: MapPlace,
  opts: {
    selected: boolean;
    showName: boolean;
    inMeal?: boolean;
    mealLabel?: string;
    onSelect: (id: string) => void;
  },
): HTMLElement {
  const inMeal = opts.inMeal === true;
  const showNamed = opts.showName || opts.selected || inMeal;
  const element = document.createElement('div');
  element.className = [
    'bm-gpin',
    opts.selected ? 'sel' : '',
    inMeal ? 'in-meal' : '',
    place.open ? '' : 'closed',
    showNamed ? '' : 'pin-only',
  ]
    .filter(Boolean)
    .join(' ');
  element.dataset.placeId = place.id;
  if (inMeal) element.dataset.inMeal = '1';
  element.style.setProperty('--pin-c', pinColorForCategory(place.category));
  element.addEventListener('click', () => opts.onSelect(place.id));

  const inner = document.createElement('span');
  inner.className = 'bm-gpin-in';
  if (showNamed) {
    const dot = document.createElement('span');
    dot.className = 'bm-gpin-dot';
    const icon = document.createElement('img');
    icon.className = 'fi';
    icon.src = foodIconUrl(place.category);
    icon.alt = '';
    dot.append(icon);
    const label = document.createElement('span');
    label.className = 'bm-gpin-label';
    const name = document.createElement('span');
    name.className = 'bm-gpin-name';
    name.textContent = place.name;
    label.append(name);
    if (inMeal) {
      const badge = document.createElement('span');
      badge.className = 'bm-map-meal-tag';
      badge.textContent = opts.mealLabel ?? IN_MEAL_BADGE_LABEL;
      label.append(badge);
    }
    inner.append(dot, label);
  } else {
    const mini = document.createElement('span');
    mini.className = 'bm-gpin-mini';
    mini.title = place.name;
    mini.setAttribute('aria-label', place.name);
    element.title = place.name;
    element.setAttribute('aria-label', place.name);
    inner.append(mini);
  }
  element.append(inner);
  return element;
}

function makeBubble(place: MapPlace): HTMLElement {
  const element = document.createElement('div');
  element.className = 'bubble';
  element.dataset.placeId = place.id;
  const title = document.createElement('b');
  title.textContent = place.name;
  // Honest label only: a stall bubble means the place has room right now.
  // Head-counts and 約飯 times come from real meal groups via
  // `makeMealBubble`; inventing them here put fabricated numbers on the map.
  const line = document.createElement('small');
  line.textContent = '有空桌';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = '想約飯';
  element.append(title, line, tag);
  return element;
}

/**
 * The floating meal card over a restaurant with active/open meals, styled
 * like v5's `.bubble`. MapLibre positions the host root (`anchor: 'bottom'`
 * plus a lift offset); the card inside is `position: relative` so the
 * inherited `.bubble` absolute/transform placement cannot fight MapLibre's
 * inline transform. With several groups at one place the card gains a
 * stacked-card depth strip, a group-count pill, and totals instead of the
 * first group's numbers.
 */
function makeMealBubble(
  place: MapPlace,
  groups: readonly PlaceMealGroup[],
  opts: { selected: boolean; onSelect: (id: string) => void },
): HTMLElement {
  const host = document.createElement('div');
  host.className = 'bm-meal-bubble-host';
  host.dataset.placeId = place.id;

  const multi = groups.length >= 2;
  const card = document.createElement('div');
  card.className = ['bubble', 'bm-meal-bubble', multi ? 'multi' : '', opts.selected ? 'sel' : '']
    .filter(Boolean)
    .join(' ');
  card.addEventListener('click', () => opts.onSelect(place.id));

  const head = document.createElement('div');
  head.className = 'bm-mb-head';
  const name = document.createElement('b');
  name.className = 'bm-mb-name';
  name.textContent = place.name;
  head.append(name);
  if (multi) {
    const count = document.createElement('span');
    count.className = 'bm-mb-count';
    count.textContent = `${groups.length} 組`;
    head.append(count);
  }

  const totalPeople = groups.reduce((sum, group) => sum + group.joinedCount, 0);
  const sub = document.createElement('small');
  sub.className = 'bm-mb-sub';
  if (multi) {
    const earliest = Math.min(...groups.map((group) => group.meetAt));
    sub.textContent = `共 ${totalPeople} 人 · 最早 ${formatHHMM(taipeiMinute(earliest))}`;
  } else {
    const group = groups[0];
    sub.textContent =
      group === undefined
        ? ''
        : `${group.joinedCount} 人約飯 · ${formatHHMM(taipeiMinute(group.meetAt))}`;
  }

  const avatarsRow = document.createElement('div');
  avatarsRow.className = 'bm-mb-avatars';
  const shownAvatars = groups.flatMap((group) => group.avatars).slice(0, 3);
  for (const avatar of shownAvatars) {
    const chip = document.createElement('span');
    chip.className = 'bm-mb-av';
    chip.append(
      creatureSvg(avatar.species, 24, {
        colour: avatar.colour,
        hat: avatar.hat,
        acc: avatar.acc,
      }),
    );
    avatarsRow.append(chip);
  }
  const extra = totalPeople - shownAvatars.length;
  if (extra > 0) {
    const more = document.createElement('span');
    more.className = 'bm-mb-av bm-mb-more';
    more.textContent = `+${extra}`;
    avatarsRow.append(more);
  }

  const pill = document.createElement('span');
  pill.className = 'bm-mb-pill';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '12');
  icon.setAttribute('height', '12');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML =
    '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>';
  pill.append(
    icon,
    document.createTextNode(multi ? `${groups.length} 組約飯進行中` : IN_MEAL_LABEL),
  );

  card.append(head, sub, avatarsRow, pill);
  host.append(card);
  return host;
}

/**
 * A bare creature `<svg>` with no `.pal` wrapper: map pins need the wrapper's
 * absolute placement, but clipped chips (meal-bubble avatars) must keep the
 * creature in normal flow inside their own box.
 */
function creatureSvg(
  species: string,
  size: number,
  opts: {
    state?: 'idle' | 'walk' | 'eat' | 'sleep' | 'hop';
    bob?: boolean;
    colour?: ColourKey;
    hat?: HatKey | null;
    acc?: AccKey | null;
    facing?: CreatureFacing;
  },
): SVGSVGElement {
  const parts = creatureParts(
    {
      species: species as Parameters<typeof creatureParts>[0]['species'],
      colour: opts.colour ?? 'orig',
      state: opts.state ?? 'idle',
      hat: opts.hat,
      acc: opts.acc,
      frame: 'visual',
      facing: opts.facing,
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
  return svg;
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
    hat?: HatKey | null;
    acc?: AccKey | null;
    facing?: CreatureFacing;
  },
): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = ['pal', opts.className].filter(Boolean).join(' ');
  wrapper.style.width = `${size}px`;
  wrapper.append(creatureSvg(species, size, opts));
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

/** A stranger's 40 px creature, optionally with the rotating intent bubble. */
function makeGhost(ghost: Ghost, withSay: boolean, onTap: (ghost: Ghost) => void): HTMLElement {
  const element = creatureElement(ghost.species, 40, {
    className: 'shadow bm-ghost',
    bob: true,
    colour: ghost.colour,
    hat: ghost.hat,
    state: ghost.state === 'eat' ? 'eat' : 'idle',
  });
  element.dataset.ghostId = ghost.ghostId;
  element.addEventListener('click', () => onTap(ghost));
  if (withSay && ghost.intent !== null) {
    const say = document.createElement('span');
    say.className = 'say show bm-say';
    say.textContent = intentLabel(ghost.intent);
    say.style.left = '50%';
    say.style.top = '-46px';
    element.append(say);
  }
  return element;
}

/** A friend's named creature with the 「{name} 在 {place}」 pill and a 想約飯 bubble. */
function makeFriend(
  friend: FriendPin,
  onTap: (userId: string) => void,
  showIntent = true,
): HTMLElement {
  const element = creatureElement(friend.species, 46, {
    className: 'bm-friend',
    name:
      friend.place === null ? friend.displayName : `${friend.displayName} 在 ${friend.place.name}`,
    colour: friend.colour,
    hat: friend.hat,
    acc: friend.acc,
  });
  element.dataset.friendId = friend.userId;
  element.addEventListener('click', () => onTap(friend.userId));
  if (showIntent && friend.intent !== null) {
    const say = document.createElement('span');
    say.className = 'say show bm-say';
    say.textContent = intentLabel(friend.intent);
    say.style.left = '50%';
    say.style.top = '-46px';
    element.append(say);
  }
  return element;
}

/**
 * A friend's precise share: their creature with the live dot, the name, and
 * when the last fix is a minute or older, how old it is (`rules.md` §3.7).
 */
function makePrecisePin(
  share: PreciseVisible,
  now: number,
  onTap: (userId: string) => void,
): HTMLElement {
  const element = creatureElement(share.species, 46, {
    className: 'bm-precise',
    colour: share.colour,
    hat: share.hat,
    acc: share.acc,
  });
  element.dataset.preciseSharer = share.sharerId;

  const pill = document.createElement('span');
  pill.className = 'name-pill bm-precise-name';
  const name = document.createElement('b');
  name.textContent = share.displayName;
  pill.append(name);
  const ageMin = share.position === null ? 0 : Math.floor((now - share.position.at) / 60_000);
  if (ageMin >= 1) {
    const age = document.createElement('small');
    age.className = 'bm-precise-age';
    age.textContent = `${ageMin} 分鐘前`;
    pill.append(age);
  }
  element.append(pill);

  const dot = document.createElement('i');
  dot.className = 'bm-precise-dot';
  element.append(dot);

  if (share.position !== null) {
    element.dataset.lat = String(share.position.lat);
    element.dataset.lng = String(share.position.lng);
    element.dataset.at = String(share.position.at);
  }
  element.addEventListener('click', () => onTap(share.sharerId));
  return element;
}

/** My own 想約飯 bubble over the me marker; same text as a stranger's ghost. */
function withMySay(element: HTMLElement, intent: AwayIntent): HTMLElement {
  const say = document.createElement('span');
  say.className = 'say show bm-say';
  say.textContent = intentLabel(intent);
  say.style.left = '50%';
  say.style.top = '-50px';
  element.append(say);
  return element;
}

/** map-away's 「{zone}・{n} 人」 pill at a zone centre. */
function makeZone(zone: ZoneCount): HTMLElement {
  const element = document.createElement('span');
  element.className = 'aw-zone';
  element.textContent = `${zone.name}・${zone.count} 人`;
  return element;
}

/** map-away's one aggregated intent bubble (no identities). */
function makeAwayBubble(intent: AwayIntent): HTMLElement {
  const element = document.createElement('span');
  element.className = 'aw-bub bm-away-bubble';
  element.textContent = awayBubbleLabel(intent);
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
  const heading = engine?.heading ?? engine?.fix?.heading ?? null;
  const town = engine?.town ?? null;
  const headingCenter =
    mode === 'away' && town !== null
      ? { lng: town.centerLng, lat: town.centerLat }
      : fix !== null
        ? { lng: fix.lng, lat: fix.lat }
        : { ...DEFAULT_MAP_CENTER };
  const mapReady = engine?.mapReady ?? false;
  const selectedPlaceId = engine?.selectedPlaceId ?? null;
  const selectPlace = engine?.selectPlace;
  const presence = engine?.presence ?? null;
  const ghosts = useMemo(() => presence?.ghosts ?? [], [presence]);
  const friends = useMemo(() => presence?.friends ?? [], [presence]);
  // While a cuisine filter is active, only strangers wanting a selected
  // cuisine stay on the map, so matching restaurants are easy to see.
  const { cuisines } = useMapFilters();
  const visibleGhosts = useMemo(
    () =>
      cuisines.length === 0
        ? ghosts
        : ghosts.filter((ghost) => ghostMatchesCuisines(ghost, cuisines)),
    [ghosts, cuisines],
  );
  const zones = useMemo(() => presence?.zones ?? [], [presence]);
  const awayIntent = presence?.awayIntent ?? null;

  // My creature's facing follows the heading relative to the map bearing
  // (with hysteresis, so 20 Hz gyro updates only re-reconcile the people
  // markers when the facing actually flips), and always shows its back
  // while navigating. Only `rotateend`/`moveend` refresh the bearing, so
  // dragging the map does not re-run this on every pixel.
  const navState = useNavState();
  const isNavigating = navState !== null;
  const [mapBearing, setMapBearing] = useState(0);
  useEffect(() => {
    if (map === null || !mapReady) return undefined;
    const syncBearing = (): void => {
      if (typeof map.getBearing === 'function') setMapBearing(map.getBearing());
    };
    syncBearing();
    map.on('rotateend', syncBearing);
    map.on('moveend', syncBearing);
    return () => {
      map.off('rotateend', syncBearing);
      map.off('moveend', syncBearing);
    };
  }, [map, mapReady]);
  const [is2D, setIs2D] = useState(false);
  useEffect(() => {
    if (map === null || !mapReady) return undefined;
    const syncIs2D = (): void => {
      setIs2D(is2DMapView(map.getZoom(), typeof map.getPitch === 'function' ? map.getPitch() : 50));
    };
    syncIs2D();
    map.on('pitch', syncIs2D);
    map.on('pitchend', syncIs2D);
    map.on('moveend', syncIs2D);
    return () => {
      map.off('pitch', syncIs2D);
      map.off('pitchend', syncIs2D);
      map.off('moveend', syncIs2D);
    };
  }, [map, mapReady]);
  const [meFacing, setMeFacing] = useState<CreatureFacing>(() =>
    resolveCharacterFacing(heading, 0, isNavigating, 'front'),
  );
  // Re-resolve the facing when its inputs change (adjust state during
  // render; an effect doing this trips react-hooks/set-state-in-effect).
  // The current facing feeds the hysteresis, so 20 Hz gyro ticks that stay
  // inside the band keep the previous value and never flip the marker.
  const [facingInputs, setFacingInputs] = useState({ heading, mapBearing, isNavigating });
  if (
    facingInputs.heading !== heading ||
    facingInputs.mapBearing !== mapBearing ||
    facingInputs.isNavigating !== isNavigating
  ) {
    setFacingInputs({ heading, mapBearing, isNavigating });
    setMeFacing(resolveCharacterFacing(heading, mapBearing, isNavigating, meFacing));
  }

  // Walking animation: GPS speed at/above 0.4 m/s, active navigation, or a
  // fix-to-fix move of at least 1.5 m within the last 3 s.
  const [movingRecently, setMovingRecently] = useState(false);
  const prevMoveFixRef = useRef<{ lat: number; lng: number } | null>(null);
  const movingTimerRef = useRef<number | undefined>(undefined);
  // Losing the fix ends the walk at once (adjust state during render; an
  // effect doing this trips react-hooks/set-state-in-effect). The effect
  // below still resets the reference fix and clears the pending timer.
  const [fixWasNull, setFixWasNull] = useState(fix === null);
  if (fixWasNull !== (fix === null)) {
    setFixWasNull(fix === null);
    if (fix === null) setMovingRecently(false);
  }
  const fixLat = fix?.lat;
  const fixLng = fix?.lng;
  useEffect(() => {
    if (fixLat === undefined || fixLng === undefined) {
      prevMoveFixRef.current = null;
      window.clearTimeout(movingTimerRef.current);
      movingTimerRef.current = undefined;
      return;
    }
    if (prevMoveFixRef.current === null) {
      prevMoveFixRef.current = { lat: fixLat, lng: fixLng };
      return;
    }
    const dist = haversineM(prevMoveFixRef.current, { lat: fixLat, lng: fixLng });
    if (dist >= 1.5) {
      prevMoveFixRef.current = { lat: fixLat, lng: fixLng };
      setMovingRecently(true);
      window.clearTimeout(movingTimerRef.current);
      movingTimerRef.current = window.setTimeout(() => {
        movingTimerRef.current = undefined;
        setMovingRecently(false);
      }, 3000);
    }
  }, [fixLat, fixLng]);
  useEffect(
    () => () => {
      window.clearTimeout(movingTimerRef.current);
    },
    [],
  );
  const gpsMoving =
    fix !== null && fix.speed !== null && Number.isFinite(fix.speed) && fix.speed >= 0.4;
  const meState: 'walk' | 'idle' = isNavigating || gpsMoving || movingRecently ? 'walk' : 'idle';

  // The 附近 N 人 pill toggles the ghost layer; the sheet and this overlay share
  // the localStorage preference through a window event.
  const [showGhosts, setShowGhosts] = useState(readShowGhosts);
  useEffect(() => {
    const onToggle = (): void => setShowGhosts(readShowGhosts());
    window.addEventListener(GHOSTS_CHANGED_EVENT, onToggle);
    return () => window.removeEventListener(GHOSTS_CHANGED_EVENT, onToggle);
  }, []);

  // v5 rotates one intent bubble at a time through strangers that have one.
  const intentGhosts = visibleGhosts.filter((ghost) => ghost.intent !== null);
  const intentGhostCount = intentGhosts.length;
  const canSay = mode === 'home' && showGhosts && intentGhostCount > 0;
  const [sayIndex, setSayIndex] = useState<number | null>(null);
  useEffect(() => {
    if (!canSay) return undefined;
    let cancelled = false;
    let cycleTimer: number | undefined;
    let hideTimer: number | undefined;
    let next = 0;
    const show = (): void => {
      if (cancelled) return;
      setSayIndex(next % intentGhostCount);
      next += 1;
      hideTimer = window.setTimeout(() => {
        if (!cancelled) setSayIndex(null);
      }, SAY_SHOW_MS);
      cycleTimer = window.setTimeout(show, SAY_INTERVAL_MS);
    };
    cycleTimer = window.setTimeout(show, SAY_FIRST_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(cycleTimer);
      window.clearTimeout(hideTimer);
    };
  }, [canSay, intentGhostCount]);
  const sayGhost =
    !canSay || sayIndex === null ? null : (intentGhosts[sayIndex % intentGhosts.length] ?? null);
  const sayGhostId = sayGhost?.ghostId ?? null;

  // My real creature and name for the home and night markers.
  const { session } = useSession();
  const { me } = useMapMe(session !== null && session.onboardingDone);
  const meSpecies = me?.species ?? 'bun';
  const meColour = me?.colour ?? 'orig';
  const meLabel = me?.displayName ?? '小晴';
  const myIntent = useMyIntent(session !== null && session.onboardingDone);
  const mealOrigin = fix ?? (town !== null ? { lat: town.centerLat, lng: town.centerLng } : null);
  const { groupsByPlace, signature: mealPlacesSig } = useActiveMealPlaces(
    session !== null && session.onboardingDone,
    mealOrigin,
  );

  // Precise shares replacing coarse friend pins (`rules.md` §3.7). The query
  // runs only while a map is on screen; SSE events patch it in place, and a
  // timer drops a share whose endsAt has passed without waiting for the poll.
  const mapVisible = useMapVisible();
  const precise = usePreciseShares(
    session !== null && session.onboardingDone && mapVisible && mapReady,
  );
  const livePrecise = useLivePreciseShares(precise.visible);

  // Tapping a label selects it and opens the place screen; the `?id=` query is
  // the contract every place-opening screen uses.
  const navigate = useNavigate();
  const location = useLocation();
  const pathnameRef = useRef(location.pathname);
  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);
  const onSelect = useCallback(
    (id: string) => {
      selectPlace?.(id);
      void navigate(`/map-place?id=${encodeURIComponent(id)}`, {
        replace: pathnameRef.current === '/map-place',
      });
    },
    [selectPlace, navigate],
  );

  // A stranger checked in somewhere without an intent opens the eating card,
  // which explains that they cannot be invited right now.
  const onGhostTap = useCallback(
    (ghost: Ghost) => {
      const screen = ghost.state === 'eat' && ghost.intent === null ? 'ghost-eat' : 'ghost-card';
      void navigate(`/${screen}?g=${encodeURIComponent(ghost.ghostId)}`);
    },
    [navigate],
  );

  // A friend's pin opens (or creates) our DM and lands on it.
  const trpcClient = useTRPCClient();
  const onFriendTap = useCallback(
    (userId: string) => {
      trpcClient.conversations.openDm
        .mutate({ userId })
        .then((data) => navigate(`/dm?id=${encodeURIComponent(data.conversationId)}`))
        .catch(() => undefined);
    },
    [trpcClient, navigate],
  );

  // People markers persist across renders in this store. MapLibre moves them
  // itself during zoom/pan, so they are reconciled only when the people data
  // changes — never on `moveend` — and a signature-preserving update only
  // calls `setLngLat` instead of recreating the DOM node.
  const peopleMarkers = useRef<PeopleMarkerStore>({ map: null, entries: new Map() });

  useEffect(() => {
    const store = peopleMarkers.current;
    if (map === null || !mapReady) {
      clearPeopleMarkers(store);
      return undefined;
    }

    const center =
      mode === 'away' && town !== null
        ? { lng: town.centerLng, lat: town.centerLat }
        : fix !== null
          ? { lng: fix.lng, lat: fix.lat }
          : { ...DEFAULT_MAP_CENTER };
    const desired = new Map<string, PeopleMarkerWant>();

    if (mode === 'night') {
      desired.set('sleep', {
        sig: ['sleep', meSpecies, meColour, meLabel].join('|'),
        lng: center.lng,
        lat: center.lat,
        anchor: 'bottom',
        dataset: { lat: String(center.lat), lng: String(center.lng) },
        create: () => {
          const sleeping = creatureElement(meSpecies, 46, {
            state: 'sleep',
            name: `${meLabel} · Zz`,
            colour: meColour,
          });
          sleeping.dataset.lat = String(center.lat);
          sleeping.dataset.lng = String(center.lng);
          return sleeping;
        },
      });
    } else if (mode === 'home') {
      if (showGhosts) {
        for (const ghost of visibleGhosts.slice(0, MAX_GHOSTS)) {
          const withSay = ghost.ghostId === sayGhostId;
          const sayText = withSay && ghost.intent !== null ? intentLabel(ghost.intent) : '';
          desired.set(`ghost:${ghost.ghostId}`, {
            sig: ['ghost', ghost.species, ghost.colour, ghost.hat ?? '', ghost.state, sayText].join(
              '|',
            ),
            lng: ghost.lng,
            lat: ghost.lat,
            anchor: 'bottom',
            create: () => makeGhost(ghost, withSay, onGhostTap),
          });
        }
      }
      // Friend pins are always on, independent of the ghost-layer toggle.
      // A precise share replaces its sharer's coarse pin while it is shown.
      const shared = new Set(livePrecise.map((share) => share.sharerId));
      for (const friend of friends) {
        if (shared.has(friend.userId)) continue;
        const showFriendSay = friendIntentMatchesCuisines(friend.intent, cuisines);
        desired.set(`friend:${friend.userId}`, {
          sig: [
            'friend',
            friend.species,
            friend.colour,
            friend.hat ?? '',
            friend.acc ?? '',
            friend.displayName,
            friend.place?.id ?? '',
            friend.place?.name ?? '',
            showFriendSay && friend.intent !== null ? intentLabel(friend.intent) : '',
          ].join('|'),
          lng: friend.lng,
          lat: friend.lat,
          anchor: 'bottom',
          create: () => makeFriend(friend, onFriendTap, showFriendSay),
        });
      }
      for (const share of livePrecise) {
        if (share.position === null) continue;
        const now = Date.now();
        const ageMin = Math.floor((now - share.position.at) / 60_000);
        desired.set(`precise:${share.sharerId}`, {
          sig: [
            'precise',
            share.species,
            share.colour,
            share.hat ?? '',
            share.acc ?? '',
            share.displayName,
            String(ageMin),
          ].join('|'),
          lng: share.position.lng,
          lat: share.position.lat,
          anchor: 'bottom',
          dataset: {
            lat: String(share.position.lat),
            lng: String(share.position.lng),
            at: String(share.position.at),
          },
          create: () => makePrecisePin(share, now, onFriendTap),
        });
      }
      const meView = is2D ? '2d' : '3d';
      const effectiveMeFacing: CreatureFacing = is2D ? 'front' : meFacing;
      desired.set('me', {
        sig: [
          'me',
          meSpecies,
          meColour,
          effectiveMeFacing,
          meState,
          meView,
          myIntent !== null ? intentLabel(myIntent) : '',
        ].join('|'),
        lng: center.lng,
        lat: center.lat,
        anchor: 'center',
        offset: is2D ? [...ME_MARKER_2D_OFFSET] : [...ME_MARKER_3D_OFFSET],
        // The e2e location tests read the marker's ground truth from the DOM.
        dataset: {
          lat: String(center.lat),
          lng: String(center.lng),
          facing: effectiveMeFacing,
          state: meState,
          view: meView,
        },
        create: () => {
          if (is2D) {
            const meElement = creatureElement(meSpecies, ME_MARKER_2D_SIZE, {
              className: 'me bm-me-2d',
              colour: meColour,
              state: meState,
              facing: 'front',
            });
            meElement.style.height = `${ME_MARKER_2D_SIZE}px`;
            meElement.style.zIndex = '1';
            if (myIntent !== null) withMySay(meElement, myIntent);
            meElement.dataset.lat = String(center.lat);
            meElement.dataset.lng = String(center.lng);
            meElement.dataset.facing = 'front';
            meElement.dataset.state = meState;
            meElement.dataset.view = '2d';
            return meElement;
          }
          const meElement = creatureElement(meSpecies, ME_MARKER_SIZE, {
            className: 'me',
            colour: meColour,
            state: meState,
            facing: meFacing,
          });
          meElement.style.height = `${ME_MARKER_SIZE}px`;
          // Sit above the ground heading arrow (`.bm-heading-arrow`, z-index 0).
          meElement.style.zIndex = '1';
          if (myIntent !== null) withMySay(meElement, myIntent);
          meElement.dataset.lat = String(center.lat);
          meElement.dataset.lng = String(center.lng);
          meElement.dataset.facing = meFacing;
          meElement.dataset.state = meState;
          meElement.dataset.view = '3d';
          return meElement;
        },
      });
    }

    if (mode === 'away') {
      for (const zone of zones) {
        desired.set(`zone:${zone.name}`, {
          sig: ['zone', zone.name, String(zone.count)].join('|'),
          lng: zone.lng,
          lat: zone.lat,
          anchor: 'center',
          create: () => makeZone(zone),
        });
      }
      if (awayIntent !== null) {
        desired.set('away-intent', {
          sig: ['away', awayBubbleLabel(awayIntent)].join('|'),
          lng: center.lng,
          lat: center.lat,
          anchor: 'center',
          create: () => makeAwayBubble(awayIntent),
        });
      }
    }

    reconcilePeopleMarkers(store, map, desired);
    return undefined;
  }, [
    map,
    mapReady,
    mode,
    fix,
    town,
    visibleGhosts,
    cuisines,
    friends,
    livePrecise,
    zones,
    awayIntent,
    showGhosts,
    sayGhostId,
    meSpecies,
    meColour,
    meLabel,
    meFacing,
    meState,
    myIntent,
    is2D,
    onGhostTap,
    onFriendTap,
  ]);

  useEffect(
    () => () => {
      clearPeopleMarkers(peopleMarkers.current);
    },
    [],
  );

  // The heading arrow rotates with the compass at up to 20 Hz; it owns
  // separate effects so `heading` never re-reconciles the people markers
  // above. It renders beneath the `me` creature (`.pal.me`, z-index 1).
  const headingArrowRef = useRef<HeadingArrowController | null>(null);

  useEffect(() => {
    if (map === null || !mapReady) return undefined;
    const controller = new HeadingArrowController(map);
    headingArrowRef.current = controller;
    return () => {
      controller.destroy();
      if (headingArrowRef.current === controller) headingArrowRef.current = null;
    };
  }, [map, mapReady]);

  useEffect(() => {
    headingArrowRef.current?.update({
      lng: headingCenter.lng,
      lat: headingCenter.lat,
      heading,
      visible: mode === 'home',
      is2D,
    });
  }, [map, mapReady, mode, headingCenter.lng, headingCenter.lat, heading, is2D]);

  // Place labels, pins and stall bubbles need screen-space decluttering, so
  // this layer alone re-renders on `moveend`/`resize`/`pitchend`. The markers
  // persist in this store across camera moves: each render reconciles the
  // desired set (by place id + signature) against the live markers, so a pan
  // that keeps the same visible places touches no DOM at all.
  const placeMarkers = useRef<PlaceMarkerStore>({ map: null, entries: new Map() });

  useEffect(() => {
    const store = placeMarkers.current;
    if (map === null || !mapReady) {
      clearPlaceMarkers(store);
      return undefined;
    }
    let disposed = false;

    const render = (): void => {
      if (disposed) return;
      const desired = new Map<string, PlaceMarkerWant>();
      const finish = (): void => {
        reconcilePlaceMarkers(store, map, desired);
      };

      // Markers live in MapLibre's zero-height canvas container; measure the
      // map element itself for screen-space decluttering.
      const bounds = map.getContainer().getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        finish();
        return;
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
        for (const { place } of projected) {
          desired.set(place.id, {
            sig: ['allpin', place.name].join('|'),
            lng: place.lng,
            lat: place.lat,
            anchor: 'center',
            create: () => makePin(place),
          });
        }
        finish();
        return;
      }

      // Flat pitch: Google-style pins instead of lifted 3D clouds.
      // Decluttered top places (and the selected place) keep their name;
      // the rest render as pin-only dots, spaced from the placed pins.
      const zoom = map.getZoom();
      const pitch = typeof map.getPitch === 'function' ? map.getPitch() : 50;
      if (is2DMapView(zoom, pitch)) {
        const visible = projected.filter(
          ({ place, x, y }) =>
            place.id === selectedPlaceId ||
            (x >= 0 && x <= bounds.width && y >= 0 && y <= bounds.height),
        );
        const namedCandidates: MapLabelCandidate[] = visible.map(({ place, x, y }) => {
          const inMeal = groupsForPlace(groupsByPlace, place.id).length > 0;
          const width = estimateLabelWidth(place.name, inMeal);
          return {
            id: place.id,
            x: x - PIN2D_DOT_RADIUS,
            y: y - PIN2D_LABEL_HEIGHT / 2,
            width,
            height: PIN2D_LABEL_HEIGHT,
            selected: place.id === selectedPlaceId,
            open: place.open,
            score: place.score,
          };
        });
        const farDotsOnly = zoom < ZOOM_2D_DOTS_ONLY;
        let named = declutterLabels(
          namedCandidates,
          [],
          farDotsOnly ? { maxLabels: PIN2D_FAR_MAX_NAMED } : {},
        );
        // The selected place and places currently in an active meal always keep
        // their label, even if decluttering dropped them.
        const forcedIds = new Set(named.map((candidate) => candidate.id));
        const forcedExtras = namedCandidates.filter(
          (candidate) =>
            !forcedIds.has(candidate.id) &&
            (candidate.selected === true || groupsForPlace(groupsByPlace, candidate.id).length > 0),
        );
        if (forcedExtras.length > 0) {
          named = [...forcedExtras, ...named];
        }
        const namedIds = new Set(named.map((candidate) => candidate.id));
        const placedPoints: { x: number; y: number }[] = [];
        for (const candidate of named) {
          const entry = visible.find(({ place }) => place.id === candidate.id);
          if (entry === undefined) continue;
          const selected = entry.place.id === selectedPlaceId;
          const mealGroups = groupsForPlace(groupsByPlace, entry.place.id);
          const inMeal = mealGroups.length > 0;
          const mealLabel = inMeal ? mealBadgeText(mealGroups) : undefined;
          desired.set(entry.place.id, {
            sig: [
              '2d-named',
              entry.place.name,
              entry.place.category,
              String(entry.place.open),
              String(selected),
              mealLabel ?? '',
            ].join('|'),
            lng: entry.place.lng,
            lat: entry.place.lat,
            anchor: 'center',
            offset: [0, 0],
            create: () =>
              make2DPin(entry.place, { selected, showName: true, inMeal, mealLabel, onSelect }),
          });
          placedPoints.push({ x: entry.x, y: entry.y });
        }
        const maxDots = farDotsOnly ? PIN2D_FAR_MAX_DOTS : PIN2D_NEAR_MAX_DOTS;
        const dotCandidates = visible
          .filter(({ place }) => !namedIds.has(place.id))
          .sort((a, b) => {
            // Same priority as `declutterLabels`, minus the named winners.
            if (a.place.open !== b.place.open) return a.place.open ? -1 : 1;
            if (a.place.score !== b.place.score) return b.place.score - a.place.score;
            if (a.place.id < b.place.id) return -1;
            if (a.place.id > b.place.id) return 1;
            return 0;
          });
        let dots = 0;
        for (const entry of dotCandidates) {
          if (dots >= maxDots) break;
          const tooClose = placedPoints.some(
            (point) => Math.hypot(point.x - entry.x, point.y - entry.y) < PIN2D_MIN_SPACING_PX,
          );
          if (tooClose) continue;
          desired.set(entry.place.id, {
            sig: ['2d-dot', entry.place.name, entry.place.category, String(entry.place.open)].join(
              '|',
            ),
            lng: entry.place.lng,
            lat: entry.place.lat,
            anchor: 'center',
            offset: [0, 0],
            create: () => make2DPin(entry.place, { selected: false, showName: false, onSelect }),
          });
          placedPoints.push({ x: entry.x, y: entry.y });
          dots += 1;
        }
        finish();
        return;
      }

      // Places with an active/open meal group get the floating meal card
      // instead of the standard label pill: the label is suppressed so the
      // two never stack, and the card is always kept (never decluttered
      // away). Per `screens.md` map-home, a stall bubble means "open table"
      // or "friend's meal today"; a meal card already covers that place, so
      // stall bubbles skip meal places.
      const lift = labelLiftPx(zoom);
      const mealBubblePlaces = projected.filter(
        ({ place }) => groupsForPlace(groupsByPlace, place.id).length > 0,
      );
      const mealBubbleIds = new Set(mealBubblePlaces.map(({ place }) => place.id));
      const bubblePlaces =
        mode === 'home'
          ? projected
              .filter(({ place }) => place.hasOpenTable === true && !mealBubbleIds.has(place.id))
              .slice(0, MAX_BUBBLES)
          : [];
      const bubbleIds = new Set(bubblePlaces.map(({ place }) => place.id));
      const bubbles = [
        ...bubblePlaces.map(({ x, y }) => ({
          x: x - BUBBLE_WIDTH / 2,
          y: y - BUBBLE_HEIGHT,
          width: BUBBLE_WIDTH,
          height: BUBBLE_HEIGHT,
        })),
        ...mealBubblePlaces.map(({ x, y }) => ({
          x: x - MEAL_BUBBLE_WIDTH / 2,
          y: y - lift - MEAL_BUBBLE_HEIGHT,
          width: MEAL_BUBBLE_WIDTH,
          height: MEAL_BUBBLE_HEIGHT,
        })),
      ];

      // Keep only labels whose lifted box actually intersects the visible
      // viewport (by more than LABEL_VIEWPORT_INSET); the selected place is
      // exempt (its anchor is already within VIEWPORT_MARGIN, as `projected`
      // guarantees). Meal-bubble places never enter the label candidates.
      const candidates: MapLabelCandidate[] = projected
        .filter(({ place, x, y }) => {
          if (mealBubbleIds.has(place.id)) return false;
          if (place.id === selectedPlaceId) return true;
          const width = estimateLabelWidth(place.name, false);
          return (
            x + width / 2 > LABEL_VIEWPORT_INSET &&
            x - width / 2 < bounds.width - LABEL_VIEWPORT_INSET &&
            y - lift > LABEL_VIEWPORT_INSET &&
            y - lift - LABEL_HEIGHT < bounds.height - LABEL_VIEWPORT_INSET
          );
        })
        .map(({ place, x, y }) => {
          const width = estimateLabelWidth(place.name, false);
          return {
            id: place.id,
            x: x - width / 2,
            y: y - lift - LABEL_HEIGHT,
            width,
            height: LABEL_HEIGHT,
            selected: place.id === selectedPlaceId,
            open: place.open,
            score: place.score,
            hasBubble: bubbleIds.has(place.id),
          };
        });

      let placed = declutterLabels(candidates, bubbles);
      // The selected label is never dropped.
      const placedIds = new Set(placed.map((candidate) => candidate.id));
      const mustShow = candidates.filter(
        (candidate) => !placedIds.has(candidate.id) && candidate.selected === true,
      );
      if (mustShow.length > 0) {
        placed = [...mustShow, ...placed];
      }
      for (const candidate of placed) {
        const entry = projected.find(({ place }) => place.id === candidate.id);
        if (entry === undefined) continue;
        const selected = entry.place.id === selectedPlaceId;
        desired.set(entry.place.id, {
          sig: [
            '3d',
            entry.place.name,
            entry.place.category,
            String(entry.place.open),
            String(selected),
          ].join('|'),
          lng: entry.place.lng,
          lat: entry.place.lat,
          anchor: 'bottom',
          offset: [0, -lift],
          create: () => makeLabel(entry.place, { selected, onSelect }),
        });
      }
      for (const { place } of mealBubblePlaces) {
        const groups = groupsForPlace(groupsByPlace, place.id);
        const selected = place.id === selectedPlaceId;
        desired.set(`meal-bubble:${place.id}`, {
          sig: [
            'meal-bubble',
            place.name,
            String(selected),
            groups
              .map((group) =>
                [
                  group.mealId,
                  group.kind,
                  String(group.meetAt),
                  String(group.joinedCount),
                  group.avatars
                    .map(
                      (avatar) =>
                        `${avatar.species}:${avatar.colour}:${avatar.hat ?? ''}:${avatar.acc ?? ''}`,
                    )
                    .join('+'),
                ].join(':'),
              )
              .join(';'),
          ].join('|'),
          lng: place.lng,
          lat: place.lat,
          anchor: 'bottom',
          offset: [0, -lift],
          create: () => makeMealBubble(place, groups, { selected, onSelect }),
        });
      }
      for (const { place } of bubblePlaces) {
        desired.set(`bubble:${place.id}`, {
          sig: ['bubble', place.name, String(place.hasOpenTable === true)].join('|'),
          lng: place.lng,
          lat: place.lat,
          anchor: 'bottom',
          create: () => makeBubble(place),
        });
      }
      finish();
    };

    map.on('moveend', render);
    map.on('resize', render);
    map.on('pitchend', render);
    render();
    return () => {
      disposed = true;
      map.off('moveend', render);
      map.off('resize', render);
      map.off('pitchend', render);
    };
  }, [
    map,
    mapReady,
    places,
    mode,
    allPlaces,
    selectedPlaceId,
    groupsByPlace,
    mealPlacesSig,
    onSelect,
  ]);

  useEffect(
    () => () => {
      clearPlaceMarkers(placeMarkers.current);
    },
    [],
  );

  return null;
}
