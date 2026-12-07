/**
 * DOM overlay system (`architecture.md` §6): place labels, stall bubbles and
 * creature markers are `maplibregl.Marker`s positioned by lng/lat. Labels are
 * decluttered on `moveend` only (`rules.md` §16); creatures never participate
 * in the declutter and are never hidden by a label.
 */
import {
  CUISINES,
  creatureParts,
  declutterLabels,
  formatHHMM,
  taipeiMinute,
  type AccKey,
  type AwayIntent,
  type ColourKey,
  type FoodKey,
  type FriendPin,
  type Ghost,
  type HatKey,
  type MapLabelCandidate,
  type PreciseVisible,
  type ZoneCount,
} from '@bitemap/shared';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

import { useSession } from '../app/useSession';
import { useTRPCClient } from '../lib/trpc';
import { useMapMe } from '../screens/map/useMapMe';
import { useMyIntent } from '../screens/map/useMyIntent';
import { foodIconUrl } from '../ui/food';
import { GHOSTS_CHANGED_EVENT, readShowGhosts } from './ghost-layer';
import { useMapEngine, type MapPlace } from './MapContext';
import { DEFAULT_MAP_CENTER } from './cameras';
import { useLivePreciseShares, useMapVisible, usePreciseShares } from './usePreciseShares';

/** The anchors this overlay uses. */
type MarkerAnchor = 'bottom' | 'center';

const LABEL_HEIGHT = 30;
const BUBBLE_WIDTH = 150;
const BUBBLE_HEIGHT = 56;
const MAX_BUBBLES = 3;
const VIEWPORT_MARGIN = 60;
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
    hat?: HatKey | null;
    acc?: AccKey | null;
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
      hat: opts.hat,
      acc: opts.acc,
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
function makeFriend(friend: FriendPin, onTap: (userId: string) => void): HTMLElement {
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
  if (friend.intent !== null) {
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
  const town = engine?.town ?? null;
  const mapReady = engine?.mapReady ?? false;
  const selectedPlaceId = engine?.selectedPlaceId ?? null;
  const selectPlace = engine?.selectPlace;
  const presence = engine?.presence ?? null;
  const ghosts = useMemo(() => presence?.ghosts ?? [], [presence]);
  const friends = useMemo(() => presence?.friends ?? [], [presence]);
  const zones = useMemo(() => presence?.zones ?? [], [presence]);
  const awayIntent = presence?.awayIntent ?? null;

  // The 附近 N 人 pill toggles the ghost layer; the sheet and this overlay share
  // the localStorage preference through a window event.
  const [showGhosts, setShowGhosts] = useState(readShowGhosts);
  useEffect(() => {
    const onToggle = (): void => setShowGhosts(readShowGhosts());
    window.addEventListener(GHOSTS_CHANGED_EVENT, onToggle);
    return () => window.removeEventListener(GHOSTS_CHANGED_EVENT, onToggle);
  }, []);

  // v5 rotates one intent bubble at a time through strangers that have one.
  const intentGhosts = ghosts.filter((ghost) => ghost.intent !== null);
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
  const onSelect = useCallback(
    (id: string) => {
      selectPlace?.(id);
      void navigate(`/map-place?id=${encodeURIComponent(id)}`);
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
        if (showGhosts) {
          for (const ghost of ghosts.slice(0, MAX_GHOSTS)) {
            add(
              makeGhost(ghost, ghost.ghostId === sayGhostId, onGhostTap),
              ghost.lng,
              ghost.lat,
              'bottom',
            );
          }
        }
        // Friend pins are always on, independent of the ghost-layer toggle.
        // A precise share replaces its sharer's coarse pin while it is shown.
        const shared = new Set(livePrecise.map((share) => share.sharerId));
        for (const friend of friends) {
          if (shared.has(friend.userId)) continue;
          add(makeFriend(friend, onFriendTap), friend.lng, friend.lat, 'bottom');
        }
        for (const share of livePrecise) {
          if (share.position === null) continue;
          add(
            makePrecisePin(share, Date.now(), onFriendTap),
            share.position.lng,
            share.position.lat,
            'bottom',
          );
        }
        const meElement = creatureElement(meSpecies, 60, { className: 'me', colour: meColour });
        if (myIntent !== null) withMySay(meElement, myIntent);
        // The e2e location tests read the marker's ground truth from the DOM.
        meElement.dataset.lat = String(center.lat);
        meElement.dataset.lng = String(center.lng);
        add(meElement, center.lng, center.lat, 'bottom');
      }

      if (mode === 'away') {
        for (const zone of zones) add(makeZone(zone), zone.lng, zone.lat, 'center');
        if (awayIntent !== null) {
          add(makeAwayBubble(awayIntent), center.lng, center.lat, 'center');
        }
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
    onGhostTap,
    onFriendTap,
    ghosts,
    friends,
    livePrecise,
    zones,
    awayIntent,
    showGhosts,
    sayGhostId,
    meSpecies,
    meColour,
    meLabel,
    myIntent,
  ]);

  return null;
}
