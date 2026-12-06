/**
 * The privacy engine (`rules.md` §3). Interface and types only: WP3.1's tests
 * pin the behaviour and a later worker implements the pure functions.
 *
 * Times are epoch milliseconds. A fix's `at` is the SERVER receipt time
 * (`PresenceFix.receivedAt`), never the device clock, so a client cannot
 * shorten the stranger delay.
 */
import type {
  AccKey,
  AwayIntent,
  ColourKey,
  FoodKey,
  FriendPin,
  Ghost,
  HatKey,
  SpeciesKey,
  TasteTag,
  ZoneCount,
} from '@bitemap/shared';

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
  void now;
  throw new Error('not implemented');
}

/**
 * Newest usable fix with `at ≤ now - STRANGER_DELAY_MS`; `null` if none or if
 * it is older than `now - PRESENCE_TTL_MS`.
 */
export function delayedFix(fixes: readonly EngineFix[], now: number): EngineFix | null {
  void fixes;
  void now;
  throw new Error('not implemented');
}

/** Newest usable fix with `at ≤ now` and `at ≥ now - PRESENCE_TTL_MS`. */
export function latestFix(fixes: readonly EngineFix[], now: number): EngineFix | null {
  void fixes;
  void now;
  throw new Error('not implemented');
}

/** Deterministic per subject per day; `distanceM` ∈ [0, PRESENCE_JITTER_MAX_M]. */
export function jitterFor(
  subjectId: string,
  day: string,
  jitterKey: Buffer,
): { bearingDeg: number; distanceM: number } {
  void subjectId;
  void day;
  void jitterKey;
  throw new Error('not implemented');
}

/** H3 res-9 cell centre of `fix`, moved by `jitterFor(subject, taipeiDay(now))`. */
export function displayPoint(
  fix: { lat: number; lng: number },
  subjectId: string,
  now: number,
  jitterKey: Buffer,
): { lat: number; lng: number } {
  void fix;
  void subjectId;
  void now;
  void jitterKey;
  throw new Error('not implemented');
}

/** What `viewer` may see of `entry` at `now`, or `null` for nothing. */
export function viewFor(
  viewer: EngineViewer,
  entry: Entry,
  now: number,
  keys: EngineKeys,
): { kind: 'ghost'; ghost: Ghost } | { kind: 'friend'; friend: FriendPin } | null {
  void viewer;
  void entry;
  void now;
  void keys;
  throw new Error('not implemented');
}

/** §3.5: may this subject count towards `viewer`'s 「附近 N 人」? */
export function countsForNearby(viewer: EngineViewer, entry: Entry, now: number): boolean {
  void viewer;
  void entry;
  void now;
  throw new Error('not implemented');
}

/** Distinct subjects that count for `viewer`, never the viewer itself. */
export function nearbyCount(viewer: EngineViewer, entries: readonly Entry[], now: number): number {
  void viewer;
  void entries;
  void now;
  throw new Error('not implemented');
}

/** §3.6: per-zone counts, omitting zones below `ZONE_MIN_COUNT`. */
export function zoneCounts(
  viewer: EngineViewer,
  zones: readonly EngineZone[],
  entries: readonly Entry[],
  now: number,
): ZoneCount[] {
  void viewer;
  void zones;
  void entries;
  void now;
  throw new Error('not implemented');
}

/** §3.6: the aggregated active `nearby` intent for `town`, or `null`. */
export function awayIntent(
  viewer: EngineViewer,
  town: { lat: number; lng: number; radiusM: number },
  entries: readonly Entry[],
  now: number,
): AwayIntent | null {
  void viewer;
  void town;
  void entries;
  void now;
  throw new Error('not implemented');
}
