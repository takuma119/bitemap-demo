/**
 * The privacy engine (`rules.md` §3): pure functions, no DB, no clock reads
 * and no logging.
 *
 * Times are epoch milliseconds. A fix's `at` is the SERVER receipt time
 * (`PresenceFix.receivedAt`), never the device clock, so a client cannot
 * shorten the stranger delay.
 */
import {
  HOME_ZONE_RADIUS_M,
  MAX_PRESENCE_FIX_ACCURACY_M,
  NEARBY_RADIUS_M,
  NIGHT_END_MIN,
  NIGHT_START_MIN,
  PRESENCE_CELL_RES,
  PRESENCE_JITTER_MAX_M,
  PRESENCE_TTL_MS,
  STRANGER_DELAY_MS,
  ZONE_MIN_COUNT,
  destination,
  haversineM,
  taipeiDay,
  taipeiMinute,
  type AccKey,
  type AwayIntent,
  type ColourKey,
  type FoodKey,
  type FriendIntent,
  type FriendPin,
  type Ghost,
  type HatKey,
  type SpeciesKey,
  type TasteTag,
  type ZoneCount,
} from '@bitemap/shared';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { createHmac } from 'node:crypto';

import { dailyAlias, ghostIdFor } from './alias';

export type Mode = 'anon' | 'count' | 'hidden';

/** `blocked` means either direction blocked the other. */
export type Relation = 'stranger' | 'friend' | 'blocked';

export interface EngineFix {
  lat: number;
  lng: number;
  accuracy: number;
  /** Server receipt time in epoch ms. */
  at: number;
}

export interface EnginePlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface EngineIntent {
  foodKey: FoodKey;
  untilAt: number;
  seats: number;
  audience: 'nearby' | 'friends';
}

export interface EngineSubject {
  userId: string;
  mode: Mode;
  homeZone: { lat: number; lng: number } | null;
  /** Any order; the engine applies the TTL and accuracy rules itself. */
  fixes: readonly EngineFix[];
  /** §5 shadow restriction: hides the ghost only; counts are unaffected. */
  restricted: boolean;
  displayName: string;
  species: SpeciesKey;
  colour: ColourKey;
  hat: HatKey | null;
  acc: AccKey | null;
  titleKey: string;
  tasteTags: TasteTag[];
  reliability: { arrived: number; total: number } | null;
  /** Only a verified school, else `null`. */
  schoolId: string | null;
  /** The subject's active (not ended) intent, if any. */
  intent: EngineIntent | null;
  /** Dwelling or counted visit right now (friend view). */
  placeNow: EnginePlace | null;
  /** A dwelling or counted visit at `now - 10 min` (stranger state). */
  eatingAtDelayed: boolean;
  /**
   * Stage-demo only (`DEMO_SCENARIO=on`): this subject is the featured
   * pinned ghost (害羞的蛋餅 near 校門口). Set by the assembler, never by a
   * client. A pinned subject bypasses the night and home-zone hiding so a
   * late-night rehearsal matches daytime; blocked/hidden/restricted rules
   * still apply.
   */
  stageDemoPinned?: boolean;
}

/** `fix` is the viewer's latest fix, with no delay. */
export interface EngineViewer {
  userId: string;
  fix: EngineFix | null;
  schoolId: string | null;
}

export interface EngineKeys {
  alias: Buffer;
  ghost: Buffer;
  jitter: Buffer;
}

export interface EngineZone {
  zoneId: string;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
}

export interface Entry {
  subject: EngineSubject;
  relation: Relation;
}

/** Taipei 23:00:00.000 ≤ t < 07:00:00.000. */
export function isNight(now: number): boolean {
  const minute = taipeiMinute(now);
  return minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN;
}

function isUsable(fix: EngineFix): boolean {
  return fix.accuracy <= MAX_PRESENCE_FIX_ACCURACY_M;
}

function newestMatching(
  fixes: readonly EngineFix[],
  predicate: (fix: EngineFix) => boolean,
): EngineFix | null {
  let best: EngineFix | null = null;
  for (const fix of fixes) {
    if (!isUsable(fix) || !predicate(fix)) continue;
    if (best === null || fix.at > best.at) best = fix;
  }
  return best;
}

/**
 * Newest usable fix with `at ≤ now - STRANGER_DELAY_MS`; `null` if none or if
 * it is older than `now - PRESENCE_TTL_MS`.
 */
export function delayedFix(fixes: readonly EngineFix[], now: number): EngineFix | null {
  const oldest = now - PRESENCE_TTL_MS;
  const newest = now - STRANGER_DELAY_MS;
  return newestMatching(fixes, (fix) => fix.at >= oldest && fix.at <= newest);
}

/** Newest usable fix with `at ≤ now` and `at ≥ now - PRESENCE_TTL_MS`. */
export function latestFix(fixes: readonly EngineFix[], now: number): EngineFix | null {
  const oldest = now - PRESENCE_TTL_MS;
  return newestMatching(fixes, (fix) => fix.at >= oldest && fix.at <= now);
}

/**
 * H3 conversion is the hot path in a snapshot (many subjects share a cell), so
 * both maps are memoised. They are bounded and hold only derived geometry;
 * the functions stay pure.
 */
const CELL_CACHE_LIMIT = 4_096;
const cellByCoord = new Map<string, string>();
const centreByCell = new Map<string, { lat: number; lng: number }>();

function cellFor(fix: { lat: number; lng: number }): string {
  const key = `${fix.lat},${fix.lng}`;
  const cached = cellByCoord.get(key);
  if (cached !== undefined) return cached;
  const cell = latLngToCell(fix.lat, fix.lng, PRESENCE_CELL_RES);
  if (cellByCoord.size >= CELL_CACHE_LIMIT) cellByCoord.clear();
  cellByCoord.set(key, cell);
  return cell;
}

/** The res-9 cell centre of `fix`. */
function cellCentre(fix: { lat: number; lng: number }): { lat: number; lng: number } {
  const cell = cellFor(fix);
  const cached = centreByCell.get(cell);
  if (cached !== undefined) return cached;
  const [lat, lng] = cellToLatLng(cell);
  const centre = { lat, lng };
  if (centreByCell.size >= CELL_CACHE_LIMIT) centreByCell.clear();
  centreByCell.set(cell, centre);
  return centre;
}

const JITTER_CACHE_LIMIT = 8_192;
const jitterCache = new Map<string, { bearingDeg: number; distanceM: number }>();

/** Deterministic per subject per day; `distanceM` ∈ [0, PRESENCE_JITTER_MAX_M]. */
export function jitterFor(
  subjectId: string,
  day: string,
  jitterKey: Buffer,
): { bearingDeg: number; distanceM: number } {
  const cacheKey = `${jitterKey.toString('base64url')}|${subjectId}|${day}`;
  const cached = jitterCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const digest = createHmac('sha256', jitterKey).update(`${subjectId}|${day}`).digest();
  const jitter = {
    bearingDeg: (digest.readUInt32BE(0) / 2 ** 32) * 360,
    distanceM: (digest.readUInt32BE(4) / 2 ** 32) * PRESENCE_JITTER_MAX_M,
  };
  if (jitterCache.size >= JITTER_CACHE_LIMIT) jitterCache.clear();
  jitterCache.set(cacheKey, jitter);
  return jitter;
}

/** H3 res-9 cell centre of `fix`, moved by `jitterFor(subject, taipeiDay(now))`. */
export function displayPoint(
  fix: { lat: number; lng: number },
  subjectId: string,
  now: number,
  jitterKey: Buffer,
): { lat: number; lng: number } {
  const centre = cellCentre(fix);
  const jitter = jitterFor(subjectId, taipeiDay(now), jitterKey);
  return destination(centre, jitter.bearingDeg, jitter.distanceM);
}

/** True for the stage-demo featured ghost (see `EngineSubject.stageDemoPinned`). */
function isStageDemoPinned(subject: EngineSubject): boolean {
  return subject.stageDemoPinned === true;
}

function isInsideHomeZone(fix: EngineFix, homeZone: { lat: number; lng: number } | null): boolean {
  return homeZone !== null && haversineM(fix, homeZone) <= HOME_ZONE_RADIUS_M;
}

function ghostIntent(subject: EngineSubject, now: number): AwayIntent | null {
  const intent = subject.intent;
  if (intent === null || intent.audience !== 'nearby' || intent.untilAt <= now) return null;
  return { foodKey: intent.foodKey, untilAt: intent.untilAt, seats: intent.seats };
}

/** §7: friends see an active intent of either audience, with its audience. */
function friendPinIntent(subject: EngineSubject, now: number): FriendIntent | null {
  const intent = subject.intent;
  if (intent === null || intent.untilAt <= now) return null;
  return {
    foodKey: intent.foodKey,
    untilAt: intent.untilAt,
    seats: intent.seats,
    audience: intent.audience,
  };
}

/** What `viewer` may see of `entry` at `now`, or `null` for nothing. */
export function viewFor(
  viewer: EngineViewer,
  entry: Entry,
  now: number,
  keys: EngineKeys,
): { kind: 'ghost'; ghost: Ghost } | { kind: 'friend'; friend: FriendPin } | null {
  const { subject, relation } = entry;
  const pinned = isStageDemoPinned(subject);
  if (relation === 'blocked' || subject.mode === 'hidden' || (!pinned && isNight(now))) {
    return null;
  }

  if (relation === 'friend') {
    const fix = latestFix(subject.fixes, now);
    if (fix === null || (!pinned && isInsideHomeZone(fix, subject.homeZone))) return null;

    const place = subject.placeNow;
    const point = place === null ? displayPoint(fix, subject.userId, now, keys.jitter) : place;
    return {
      kind: 'friend',
      friend: {
        userId: subject.userId,
        displayName: subject.displayName,
        species: subject.species,
        colour: subject.colour,
        hat: subject.hat,
        acc: subject.acc,
        lat: point.lat,
        lng: point.lng,
        place: place === null ? null : { id: place.id, name: place.name },
        intent: friendPinIntent(subject, now),
      },
    };
  }

  if (subject.mode !== 'anon' || subject.restricted) return null;
  const fix = delayedFix(subject.fixes, now);
  if (fix === null || (!pinned && isInsideHomeZone(fix, subject.homeZone))) return null;

  const point = displayPoint(fix, subject.userId, now, keys.jitter);
  const day = taipeiDay(now);
  const ghost: Ghost = {
    ghostId: ghostIdFor(subject.userId, day, keys.ghost),
    lat: point.lat,
    lng: point.lng,
    alias: dailyAlias(subject.userId, day, keys.alias),
    species: subject.species,
    colour: subject.colour,
    hat: subject.hat,
    state: subject.eatingAtDelayed ? 'eat' : 'idle',
    titleKey: subject.titleKey,
    tasteTags: [...subject.tasteTags],
    reliability: subject.reliability,
    sameSchool:
      viewer.schoolId !== null && subject.schoolId !== null && viewer.schoolId === subject.schoolId,
    intent: ghostIntent(subject, now),
  };
  return { kind: 'ghost', ghost };
}

/**
 * §3.5/§3.6: may `entry` count for `viewer` at all? Independent of the viewer's
 * fix (zones are also counted on map-away, where the viewer is far away or has
 * no fix).
 */
function countableSubject(viewer: EngineViewer, entry: Entry, now: number): boolean {
  const { subject, relation } = entry;
  if (relation === 'blocked') return false;
  if (subject.userId === viewer.userId) return false;
  const pinned = isStageDemoPinned(subject);
  if (subject.mode === 'hidden' || (!pinned && isNight(now))) return false;

  const fix = delayedFix(subject.fixes, now);
  return fix !== null && (pinned || !isInsideHomeZone(fix, subject.homeZone));
}

/** §3.5: may this subject count towards `viewer`'s 「附近 N 人」? */
export function countsForNearby(viewer: EngineViewer, entry: Entry, now: number): boolean {
  if (viewer.fix === null) return false;
  if (!countableSubject(viewer, entry, now)) return false;
  const fix = delayedFix(entry.subject.fixes, now);
  if (fix === null) return false;
  return haversineM(viewer.fix, cellCentre(fix)) <= NEARBY_RADIUS_M;
}

/** Distinct subjects that count for `viewer`, never the viewer itself. */
export function nearbyCount(viewer: EngineViewer, entries: readonly Entry[], now: number): number {
  const counted = new Set<string>();
  for (const entry of entries) {
    if (countsForNearby(viewer, entry, now)) counted.add(entry.subject.userId);
  }
  return counted.size;
}

/** §3.6: per-zone counts, omitting zones below `ZONE_MIN_COUNT`. */
export function zoneCounts(
  viewer: EngineViewer,
  zones: readonly EngineZone[],
  entries: readonly Entry[],
  now: number,
): ZoneCount[] {
  const counts: ZoneCount[] = [];
  for (const zone of zones) {
    const counted = new Set<string>();
    for (const entry of entries) {
      if (!countableSubject(viewer, entry, now)) continue;
      const fix = delayedFix(entry.subject.fixes, now);
      if (fix === null) continue;
      if (haversineM(cellCentre(fix), zone) <= zone.radiusM) {
        counted.add(entry.subject.userId);
      }
    }
    if (counted.size >= ZONE_MIN_COUNT) {
      counts.push({
        zoneId: zone.zoneId,
        name: zone.name,
        lat: zone.lat,
        lng: zone.lng,
        count: counted.size,
      });
    }
  }
  return counts;
}

/** §3.6: the aggregated active `nearby` intent for `town`, or `null`. */
export function awayIntent(
  viewer: EngineViewer,
  town: { lat: number; lng: number; radiusM: number },
  entries: readonly Entry[],
  now: number,
): AwayIntent | null {
  void viewer;
  const night = isNight(now);
  interface Group {
    foodKey: FoodKey;
    count: number;
    untilAt: number;
    seats: number;
  }
  const groups = new Map<FoodKey, Group>();

  for (const entry of entries) {
    const { subject, relation } = entry;
    const pinned = isStageDemoPinned(subject);
    if (night && !pinned) continue;
    if (relation === 'blocked' || subject.mode !== 'anon' || subject.restricted) continue;
    const intent = subject.intent;
    if (intent === null || intent.audience !== 'nearby' || intent.untilAt <= now) continue;

    const fix = delayedFix(subject.fixes, now);
    if (fix === null || (!pinned && isInsideHomeZone(fix, subject.homeZone))) continue;
    if (haversineM(cellCentre(fix), town) > town.radiusM) continue;

    const existing = groups.get(intent.foodKey);
    if (existing === undefined) {
      groups.set(intent.foodKey, {
        foodKey: intent.foodKey,
        count: 1,
        untilAt: intent.untilAt,
        seats: intent.seats,
      });
    } else {
      existing.count += 1;
      // The winning until-time is the earliest; ties prefer the larger table.
      if (
        intent.untilAt < existing.untilAt ||
        (intent.untilAt === existing.untilAt && intent.seats > existing.seats)
      ) {
        existing.untilAt = intent.untilAt;
        existing.seats = intent.seats;
      }
    }
  }

  let best: Group | null = null;
  for (const group of groups.values()) {
    if (
      best === null ||
      group.count > best.count ||
      (group.count === best.count && group.untilAt < best.untilAt) ||
      (group.count === best.count && group.untilAt === best.untilAt && group.foodKey < best.foodKey)
    ) {
      best = group;
    }
  }

  return best === null ? null : { foodKey: best.foodKey, untilAt: best.untilAt, seats: best.seats };
}
