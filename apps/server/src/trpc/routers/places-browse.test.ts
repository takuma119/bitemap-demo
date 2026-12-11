/**
 * WP2.4 browse API acceptance tests. The §15.1 filter/order and the §15 picks
 * ranking are checked against an independent reference implementation that
 * reads the same DB, never against hand-written expected arrays.
 */
import {
  DAY_MS,
  addDays,
  createFakeClock,
  createIdFactory,
  expandWeek,
  fixedClock,
  formatHHMM,
  haversineM,
  mulberry32,
  openState,
  taipeiDay,
  taipeiMinute,
  taipeiTimeAt,
  taipeiWeekday,
  walkMinutes,
  type HoursInterval,
  type PlaceFilters,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow, type RowValues } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { TOWN } from '../../../seed/town';
import { isLatePlace } from '../../stats/revisit';
import type { Context } from '../context';
import { appRouter } from '../root';

const MON_NOW = taipeiTimeAt('2026-12-07', 12 * 60 + 8);
const FRI_NOW = taipeiTimeAt('2026-12-11', 23 * 60 + 30);
const SUN_NOW = taipeiTimeAt('2026-12-13', 8 * 60);
const FAR = { lat: 24.9, lng: 121.2 };
const SOCIAL_ORIGIN = { lat: 24.85, lng: 121.15 };
const PICK_ORIGIN = { lat: 24.8, lng: 121.1 };

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function newDb(opts: { mock?: boolean; now?: number } = {}): DbHandle {
  const h = createTestDb();
  seedBase(h);
  if (opts.mock !== false) seedMock(h, { now: opts.now ?? MON_NOW, seed: MOCK_SEED });
  handles.push(h);
  return h;
}

let sharedMock: DbHandle | undefined;

/**
 * The one seeded mock world shared by every read-only describe (seeding it
 * costs seconds; read-only tests must not each pay for a fresh copy).
 * Mutating tests keep their own isolated `newDb` handles.
 */
function sharedMockDb(): DbHandle {
  if (sharedMock === undefined) {
    sharedMock = createTestDb();
    seedBase(sharedMock);
    seedMock(sharedMock, { now: MON_NOW, seed: MOCK_SEED });
    handles.push(sharedMock);
  }
  return sharedMock;
}

function callerFor(h: DbHandle, userId: string | null, now: number) {
  const clock = createFakeClock(now);
  const ctx: Context = {
    userId,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new EventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
  };
  return appRouter.createCaller(ctx);
}

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

let fixtureSerial = 0;
const fixtureIds = createIdFactory(fixedClock(MON_NOW), mulberry32(0x62726f77));

function insertPlace(
  h: DbHandle,
  opts: {
    name?: string;
    category?: string;
    lat: number;
    lng: number;
    priceMin?: number | null;
    priceMax?: number | null;
    townId?: string | null;
    rating?: number | null;
    ratingCount?: number | null;
    status?: string;
    hours?: HoursInterval[] | null;
    soloShare?: number | null;
    score?: number;
    visitors?: number;
    revisitRate?: number;
  },
): string {
  fixtureSerial += 1;
  const id = fixtureIds.next();
  const name = opts.name ?? `測試店 ${fixtureSerial}`;
  const stats =
    opts.soloShare !== undefined ||
    opts.score !== undefined ||
    opts.visitors !== undefined ||
    opts.revisitRate !== undefined;
  insertRow(h.sqlite, 'places', {
    id,
    town_id: opts.townId ?? null,
    name,
    category: opts.category ?? 'ramen',
    lat: opts.lat,
    lng: opts.lng,
    address: null,
    price_min: opts.priceMin ?? 50,
    price_max: opts.priceMax === undefined ? 100 : opts.priceMax,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating: opts.rating ?? 4,
    rating_count: opts.ratingCount ?? 100,
    rating_source: opts.rating === null ? null : 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'mock',
    hours_raw: null,
    hours_checked_at: MON_NOW,
    status: opts.status ?? 'active',
    why: null,
    search_name: name,
    search_initials: '',
    is_mock: 1,
    updated_at: MON_NOW,
    created_at: MON_NOW,
  });
  const hours = opts.hours === undefined ? allDayHours() : opts.hours;
  if (hours !== null) {
    for (const interval of hours) {
      insertRow(h.sqlite, 'place_hours', {
        place_id: id,
        weekday: interval.weekday,
        open_min: interval.openMin,
        close_min: interval.closeMin,
        created_at: MON_NOW,
      });
    }
  }
  if (stats) {
    insertRow(h.sqlite, 'place_stats', {
      place_id: id,
      visitors_180d: opts.visitors ?? 20,
      returners_180d: 10,
      revisit_rate: opts.revisitRate ?? 0.5,
      score: opts.score ?? 0.5,
      stamps_7d: 0,
      solo_share: opts.soloShare ?? 0,
      updated_at: MON_NOW,
      created_at: MON_NOW,
    });
  }
  return id;
}

function allDayHours(): HoursInterval[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    openMin: 0,
    closeMin: 1440,
  }));
}

function ensureProfileTown(h: DbHandle, userId: string, townId: string): void {
  h.sqlite.prepare('UPDATE profiles SET town_id = ? WHERE user_id = ?').run(townId, userId);
}

function addFriend(h: DbHandle, a: string, b: string, source = 'mock'): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source,
    created_at: MON_NOW,
  });
}

function addBlock(h: DbHandle, blocker: string, blocked: string): void {
  insertRow(h.sqlite, 'blocks', {
    blocker_id: blocker,
    blocked_id: blocked,
    created_at: MON_NOW,
  });
}

function addVisit(
  h: DbHandle,
  opts: { userId: string; placeId: string; visitDay: string; countedAt: number; isMock?: boolean },
): void {
  insertRow(h.sqlite, 'visits', {
    id: fixtureIds.next(),
    user_id: opts.userId,
    place_id: opts.placeId,
    visit_day: opts.visitDay,
    arrived_at: opts.countedAt - 3 * 60_000,
    pressed_at: opts.countedAt,
    counted_at: opts.countedAt,
    status: 'counted',
    method: 'auto',
    meal_id: null,
    comment: null,
    comment_at: null,
    comment_hidden: 0,
    spoofed: 0,
    is_mock: opts.isMock === true ? 1 : 0,
    created_at: opts.countedAt,
  });
}

function addMeal(
  h: DbHandle,
  opts: {
    hostUserId: string;
    placeId: string;
    meetAt: number;
    openToNearby?: boolean;
    members: string[];
    state?: string;
  },
): void {
  const mealId = fixtureIds.next();
  const row: RowValues = {
    id: mealId,
    host_user_id: opts.hostUserId,
    title: '測試飯局',
    meet_at: opts.meetAt,
    meet_lat: FAR.lat,
    meet_lng: FAR.lng,
    meet_label: '測試',
    meet_spot_id: null,
    mode: 'fixed',
    place_id: opts.placeId,
    state: opts.state ?? 'decided',
    budget_max: null,
    open_to_nearby: opts.openToNearby === true ? 1 : 0,
    approval_required: 0,
    women_only: 0,
    same_school_only: 0,
    capacity: 5,
    deck_round: 1,
    decided_at: null,
    decision_kind: null,
    roulette_seed: null,
    spin_start_at: null,
    done_at: null,
    is_mock: 0,
    updated_at: opts.meetAt,
    version: 1,
    created_at: opts.meetAt - 60_000,
  };
  insertRow(h.sqlite, 'meals', row);
  opts.members.forEach((userId, index) => {
    insertRow(h.sqlite, 'meal_members', {
      meal_id: mealId,
      member_key: `u:${userId}`,
      user_id: userId,
      guest_id: null,
      role: index === 0 ? 'host' : 'member',
      status: 'joined',
      joined_at: opts.meetAt - 60_000,
      swipe_done_at: null,
      eta_min: null,
      eta_at: null,
      arrived_at: null,
      arrival_method: null,
      created_at: opts.meetAt - 60_000,
    });
  });
}

function addIntent(
  h: DbHandle,
  opts: {
    userId: string;
    foodKey: string;
    untilAt: number;
    audience?: 'nearby' | 'friends';
  },
): void {
  insertRow(h.sqlite, 'intents', {
    id: fixtureIds.next(),
    user_id: opts.userId,
    food_key: opts.foodKey,
    until_at: opts.untilAt,
    seats: 2,
    audience: opts.audience ?? 'nearby',
    ended_at: null,
    created_at: MON_NOW,
  });
}

function addVote(h: DbHandle, placeId: string, tagKey: string, userId: string): void {
  insertRow(h.sqlite, 'place_tag_votes', {
    place_id: placeId,
    tag_key: tagKey,
    user_id: userId,
    created_at: MON_NOW,
  });
}

// ---------------------------------------------------------------------------
// Independent reference: §15.1 filter and order
// ---------------------------------------------------------------------------

interface RefPlace {
  id: string;
  category: string;
  lat: number;
  lng: number;
  priceMax: number | null;
  score: number;
  soloShare: number | null;
  hours: HoursInterval[] | null;
  tagVotes: Record<string, number>;
}

function loadRefPlaces(h: DbHandle): RefPlace[] {
  const rows = h.sqlite
    .prepare(
      `SELECT p.id, p.category, p.lat, p.lng, p.price_max, s.score, s.solo_share
         FROM places p LEFT JOIN place_stats s ON s.place_id = p.id
        WHERE p.status = 'active'`,
    )
    .all() as Array<Record<string, unknown>>;
  const hoursByPlace = new Map<string, HoursInterval[]>();
  const hourRows = h.sqlite
    .prepare('SELECT place_id, weekday, open_min, close_min FROM place_hours')
    .all() as Array<Record<string, unknown>>;
  for (const row of hourRows) {
    const placeId = row['place_id'] as string;
    const list = hoursByPlace.get(placeId) ?? [];
    list.push({
      weekday: row['weekday'] as number,
      openMin: row['open_min'] as number,
      closeMin: row['close_min'] as number,
    });
    hoursByPlace.set(placeId, list);
  }
  const votesByPlace = new Map<string, Record<string, number>>();
  const voteRows = h.sqlite.prepare('SELECT place_id, tag_key FROM place_tag_votes').all() as Array<
    Record<string, unknown>
  >;
  for (const row of voteRows) {
    const placeId = row['place_id'] as string;
    const counts = votesByPlace.get(placeId) ?? {};
    const tag = row['tag_key'] as string;
    counts[tag] = (counts[tag] ?? 0) + 1;
    votesByPlace.set(placeId, counts);
  }
  return rows.map((row) => ({
    id: row['id'] as string,
    category: row['category'] as string,
    lat: row['lat'] as number,
    lng: row['lng'] as number,
    priceMax: row['price_max'] === null ? null : (row['price_max'] as number),
    score: (row['score'] as number | null) ?? 0,
    soloShare: row['solo_share'] === null ? null : (row['solo_share'] as number),
    hours: hoursByPlace.get(row['id'] as string) ?? null,
    tagVotes: votesByPlace.get(row['id'] as string) ?? {},
  }));
}

function refMatches(
  place: RefPlace,
  filters: PlaceFilters,
  now: number,
  distanceM: number,
): boolean {
  const cuisines = (filters.cuisines ?? []) as readonly string[];
  if (cuisines.length > 0 && !cuisines.includes(place.category)) return false;
  if (filters.openNow === true && openState(place.hours, now)?.open !== true) return false;
  if (filters.priceMax !== undefined) {
    if (place.priceMax === null || place.priceMax > filters.priceMax) return false;
  }
  if (filters.late === true && !isLatePlace(place.hours)) return false;
  if (filters.solo === true) {
    const byTag = (place.tagVotes['solo_ok'] ?? 0) >= 3;
    const byShare = place.soloShare !== null && place.soloShare >= 0.5;
    if (!byTag && !byShare) return false;
  }
  if (filters.noQueue === true && (place.tagVotes['no_queue'] ?? 0) < 3) return false;
  if (filters.walkMaxMin !== undefined && walkMinutes(distanceM) > filters.walkMaxMin) {
    return false;
  }
  return true;
}

interface RefOrdered {
  id: string;
  rank: number;
  score: number;
  distanceM: number;
}

function refOrdered(
  places: readonly RefPlace[],
  origin: { lat: number; lng: number },
  radiusM: number,
  filters: PlaceFilters,
  now: number,
): RefOrdered[] {
  const ordered: RefOrdered[] = [];
  for (const place of places) {
    const distanceM = haversineM(origin, { lat: place.lat, lng: place.lng });
    if (distanceM > radiusM) continue;
    if (!refMatches(place, filters, now, distanceM)) continue;
    const state = openState(place.hours, now);
    const rank = state === null ? 1 : state.open ? 0 : 2;
    ordered.push({ id: place.id, rank, score: place.score, distanceM });
  }
  ordered.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.score - a.score ||
      a.distanceM - b.distanceM ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return ordered;
}

async function pageIds(
  caller: ReturnType<typeof callerFor>,
  input: { lat: number; lng: number; radiusM?: number; limit: number } & PlaceFilters,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 1000; guard += 1) {
    const page = await caller.places.nearby({ ...input, cursor });
    ids.push(...page.items.map((item) => item.id));
    if (page.nextCursor === null) return ids;
    cursor = page.nextCursor;
  }
  throw new Error('pagination did not terminate');
}

// ---------------------------------------------------------------------------
// §15.1 filters against the seeded mock world
// ---------------------------------------------------------------------------

describe('places.nearby §15.1 filters', () => {
  const h = sharedMockDb();
  const placeIds = (
    h.sqlite.prepare('SELECT id FROM places ORDER BY id').all() as Array<Record<string, string>>
  ).map((row) => row.id);
  const personaIds = (
    h.sqlite.prepare('SELECT id FROM users WHERE is_mock = 1 ORDER BY id LIMIT 12').all() as Array<
      Record<string, string>
    >
  ).map((row) => row.id);

  // Give the filters real tag votes: three places pass, the rest do not.
  for (let index = 0; index < 3; index += 1) {
    const placeId = placeIds[index];
    if (placeId === undefined) continue;
    for (let user = 0; user < 3; user += 1) {
      addVote(h, placeId, 'solo_ok', personaIds[(index * 3 + user) % personaIds.length] ?? '');
    }
  }
  for (let index = 3; index < 6; index += 1) {
    const placeId = placeIds[index];
    if (placeId === undefined) continue;
    for (let user = 0; user < 3; user += 1) {
      addVote(h, placeId, 'no_queue', personaIds[(index * 3 + user) % personaIds.length] ?? '');
    }
  }
  for (let index = 6; index < 8; index += 1) {
    const placeId = placeIds[index];
    if (placeId === undefined) continue;
    for (let user = 0; user < 2; user += 1) {
      addVote(h, placeId, 'no_queue', personaIds[(index * 3 + user) % personaIds.length] ?? '');
    }
  }

  // Reference rows load once: the votes above are the only writes to the
  // shared seeded world, and the other read-only describes never write.
  const ref = loadRefPlaces(h);

  const instants = [MON_NOW, FRI_NOW, SUN_NOW];
  const filterCases: Array<[string, PlaceFilters]> = [
    ['none', {}],
    ['cuisines x1', { cuisines: ['ramen'] }],
    ['cuisines x3', { cuisines: ['ramen', 'noodles', 'dessert'] }],
    ['openNow', { openNow: true }],
    ['priceMax', { priceMax: 150 }],
    ['late', { late: true }],
    ['solo', { solo: true }],
    ['noQueue', { noQueue: true }],
    ['walkMaxMin', { walkMaxMin: 5 }],
    ['combo 1', { openNow: true, cuisines: ['ramen', 'bento', 'curry'] }],
    ['combo 2', { priceMax: 200, walkMaxMin: 5, noQueue: true }],
    ['combo 3', { late: true, solo: true, cuisines: ['noodles', 'snack', 'drink'] }],
  ];

  for (const now of instants) {
    it(`matches the reference order at ${taipeiDay(now)} ${formatHHMM(taipeiMinute(now))}`, async () => {
      const caller = callerFor(h, null, now);
      for (const [label, filters] of filterCases) {
        const expected = refOrdered(ref, TOWN.center, 1500, filters, now).map((row) => row.id);
        // Page at the schema maximum: every case still walks cursors when
        // its result set exceeds one page, without 20 calls per case.
        const actual = await pageIds(caller, {
          lat: TOWN.center.lat,
          lng: TOWN.center.lng,
          radiusM: 1500,
          limit: 50,
          ...filters,
        });
        expect(actual, label).toEqual(expected);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

describe('places.nearby filter boundaries', () => {
  const h = newDb({ mock: false });
  const townId = (h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string }).id;
  const users = [0, 1, 2, 3].map(() => createUserWithProfile(h.sqlite));
  const voters = users.slice(0, 3).filter((id): id is string => id !== undefined);
  for (const id of voters) ensureProfileTown(h, id, townId);

  const price150 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, priceMax: 150 });
  const price151 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, priceMax: 151 });
  const solo2 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, soloShare: 0 });
  const solo3 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, soloShare: 0 });
  const share049 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, soloShare: 0.49 });
  const share050 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, soloShare: 0.5 });
  const queue2 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng });
  const queue3 = insertPlace(h, { lat: FAR.lat, lng: FAR.lng });
  const walk5 = insertPlace(h, {
    lat: haversineDestination(FAR, 90, 300).lat,
    lng: haversineDestination(FAR, 90, 300).lng,
  });
  const walk6 = insertPlace(h, {
    lat: haversineDestination(FAR, 90, 301).lat,
    lng: haversineDestination(FAR, 90, 301).lng,
  });
  const radius499 = insertPlace(h, {
    lat: haversineDestination(FAR, 0, 499).lat,
    lng: haversineDestination(FAR, 0, 499).lng,
  });
  const radius501 = insertPlace(h, {
    lat: haversineDestination(FAR, 180, 501).lat,
    lng: haversineDestination(FAR, 180, 501).lng,
  });
  const unknownHours = insertPlace(h, {
    lat: FAR.lat,
    lng: FAR.lng,
    hours: null,
    priceMax: null,
  });

  for (const tag of ['solo_ok'] as const) {
    addVote(h, solo2, tag, voters[0] ?? '');
    addVote(h, solo2, tag, voters[1] ?? '');
    for (const voter of voters) addVote(h, solo3, tag, voter);
  }
  for (const voter of voters.slice(0, 2)) addVote(h, queue2, 'no_queue', voter);
  for (const voter of voters) addVote(h, queue3, 'no_queue', voter);

  const caller = callerFor(h, null, MON_NOW);

  it('price_max 150 vs 151 at priceMax 150', async () => {
    const ids = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
      priceMax: 150,
    });
    expect(ids).toContain(price150);
    expect(ids).not.toContain(price151);
  });

  it('一個人吃 needs 3 votes or solo_share >= 0.5', async () => {
    const ids = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
      solo: true,
    });
    expect(ids).not.toContain(solo2);
    expect(ids).toContain(solo3);
    expect(ids).not.toContain(share049);
    expect(ids).toContain(share050);
  });

  it('不用排隊 needs 3 votes', async () => {
    const ids = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
      noQueue: true,
    });
    expect(ids).not.toContain(queue2);
    expect(ids).toContain(queue3);
  });

  it('walkMaxMin includes exactly n and excludes n+1', async () => {
    const ids = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
      walkMaxMin: 5,
    });
    expect(ids).toContain(walk5);
    expect(ids).not.toContain(walk6);
  });

  it('radius includes 1 m inside and excludes 1 m outside', async () => {
    const ids = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 500,
      limit: 50,
    });
    expect(ids).toContain(radius499);
    expect(ids).not.toContain(radius501);
  });

  it('unknown hours sort after open and are excluded by openNow', async () => {
    const all = await caller.places.nearby({
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
    });
    const unknown = all.items.find((item) => item.id === unknownHours);
    expect(unknown?.open).toBeNull();
    const openNow = await pageIds(caller, {
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
      openNow: true,
    });
    expect(openNow).not.toContain(unknownHours);
  });
});

describe('places.nearby summary fields', () => {
  const h = newDb({ mock: false });
  const users = [0, 1, 2].map(() => createUserWithProfile(h.sqlite));
  const voters = users.filter((id): id is string => id !== undefined);
  const below = insertPlace(h, {
    lat: FAR.lat,
    lng: FAR.lng,
    visitors: 9,
    revisitRate: 0.4,
  });
  const atThreshold = insertPlace(h, {
    lat: FAR.lat,
    lng: FAR.lng,
    visitors: 10,
    revisitRate: 0.7,
  });
  const tie = insertPlace(h, { lat: FAR.lat, lng: FAR.lng, visitors: 10 });
  for (const voter of voters) {
    addVote(h, atThreshold, 'no_queue', voter);
    addVote(h, tie, 'solo_ok', voter);
    addVote(h, tie, 'long_stay', voter);
  }

  it('nulls revisit below 10 visitors and picks the top tag in catalog order', async () => {
    const caller = callerFor(h, null, MON_NOW);
    const { items } = await caller.places.nearby({
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 50,
    });
    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(below)?.revisit).toBeNull();
    expect(byId.get(atThreshold)?.revisit).toEqual({ rate: 0.7, visitors: 10 });
    expect(byId.get(atThreshold)?.topTag).toEqual({ key: 'no_queue', votes: 3 });
    // solo_ok and long_stay tie at 3; solo_ok comes first in the catalog.
    expect(byId.get(tie)?.topTag).toEqual({ key: 'solo_ok', votes: 3 });
  });
});

/** Mirrors `destination()` locally so the test does not trust the API's geo. */
function haversineDestination(
  origin: { lat: number; lng: number },
  bearingDeg: number,
  distanceM: number,
): { lat: number; lng: number } {
  const radius = 6_371_008.8;
  const rad = Math.PI / 180;
  const lat1 = origin.lat * rad;
  const lng1 = origin.lng * rad;
  const theta = bearingDeg * rad;
  const delta = distanceM / radius;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { lat: Number((lat2 / rad).toFixed(6)), lng: Number((lng2 / rad).toFixed(6)) };
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

describe('places.nearby pagination', () => {
  it('concatenates to the full reference order for limits 1, 3, 7, 20, 50 and never duplicates', async () => {
    // A small synthetic world: cursor behaviour per limit does not need the
    // seeded 140 places (full-world paging at limit 50 is covered by the
    // §15.1 filters above, which walk the shared seeded world).
    const h = newDb({ mock: false });
    for (let i = 0; i < 13; i += 1) {
      insertPlace(h, { lat: FAR.lat, lng: FAR.lng, score: (i % 3) - 1 });
    }
    const caller = callerFor(h, null, MON_NOW);
    const ref = loadRefPlaces(h);
    const expected = refOrdered(ref, FAR, 800, {}, MON_NOW).map((row) => row.id);
    expect(expected).toHaveLength(13);
    for (const limit of [1, 3, 7, 20, 50]) {
      const ids = await pageIds(caller, {
        lat: FAR.lat,
        lng: FAR.lng,
        radiusM: 800,
        limit,
      });
      expect(ids, `limit ${limit}`).toEqual(expected);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('survives a place inserted between page 1 and page 2', async () => {
    const h = newDb({ mock: false });
    for (let i = 0; i < 10; i += 1) {
      insertPlace(h, { lat: FAR.lat, lng: FAR.lng });
    }
    const caller = callerFor(h, null, MON_NOW);
    const first = await caller.places.nearby({
      lat: FAR.lat,
      lng: FAR.lng,
      radiusM: 800,
      limit: 3,
    });
    expect(first.nextCursor).not.toBeNull();
    const inserted = insertPlace(h, {
      lat: FAR.lat,
      lng: FAR.lng,
      score: -100,
      priceMax: 100,
    });
    const ids = first.items.map((item) => item.id);
    let cursor: string | undefined = first.nextCursor ?? undefined;
    while (cursor !== undefined) {
      const page = await caller.places.nearby({
        lat: FAR.lat,
        lng: FAR.lng,
        radiusM: 800,
        limit: 3,
        cursor,
      });
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(inserted);
    const ref = loadRefPlaces(h);
    const expected = refOrdered(ref, FAR, 800, {}, MON_NOW).map((row) => row.id);
    expect(ids).toEqual(expected);
  });

  it('rejects a tampered cursor with BAD_REQUEST', async () => {
    const h = newDb({ mock: false });
    const caller = callerFor(h, null, MON_NOW);
    await expect(
      caller.places.nearby({
        lat: TOWN.center.lat,
        lng: TOWN.center.lng,
        cursor: 'not-a-cursor',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const malformed = Buffer.from('{"nope":true}', 'utf8').toString('base64url');
    await expect(
      caller.places.nearby({
        lat: TOWN.center.lat,
        lng: TOWN.center.lng,
        cursor: malformed,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

// ---------------------------------------------------------------------------
// forMap filters
// ---------------------------------------------------------------------------

describe('places.forMap filters', () => {
  it('returns exactly the reference set for its town', async () => {
    const h = sharedMockDb();
    const caller = callerFor(h, null, MON_NOW);
    const filters: PlaceFilters = { openNow: true, cuisines: ['ramen', 'curry'] };
    const result = await caller.places.forMap({ townId: 'cycu', filters });
    const ref = loadRefPlaces(h).filter((place) => refMatches(place, filters, MON_NOW, 0));
    expect(new Set(result.items.map((item) => item.id))).toEqual(
      new Set(ref.map((place) => place.id)),
    );
  });
});

// ---------------------------------------------------------------------------
// Social line
// ---------------------------------------------------------------------------

describe('places.nearby social line', () => {
  const h = newDb({ mock: false });
  const townId = (h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string }).id;
  const viewer = createUserWithProfile(h.sqlite);
  const friend = createUserWithProfile(h.sqlite);
  const mockFriend = createUserWithProfile(h.sqlite, { is_mock: 1 });
  h.sqlite.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run('好友', friend);
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?')
    .run('假朋友', mockFriend);
  const blockedFriend = createUserWithProfile(h.sqlite);
  const stranger = createUserWithProfile(h.sqlite);
  const intentUserA = createUserWithProfile(h.sqlite);
  const intentUserB = createUserWithProfile(h.sqlite);
  const persona = createUserWithProfile(h.sqlite, { is_mock: 1 });
  for (const id of [
    viewer,
    friend,
    mockFriend,
    blockedFriend,
    stranger,
    intentUserA,
    intentUserB,
    persona,
  ]) {
    ensureProfileTown(h, id, townId);
  }

  const placeFriends = insertPlace(h, { lat: SOCIAL_ORIGIN.lat, lng: SOCIAL_ORIGIN.lng });
  const placeMeal = insertPlace(h, {
    lat: SOCIAL_ORIGIN.lat,
    lng: SOCIAL_ORIGIN.lng,
    category: 'curry',
  });
  const placeOpen = insertPlace(h, {
    lat: SOCIAL_ORIGIN.lat,
    lng: SOCIAL_ORIGIN.lng,
    category: 'bento',
  });
  const placeHidden = insertPlace(h, {
    lat: SOCIAL_ORIGIN.lat,
    lng: SOCIAL_ORIGIN.lng,
    category: 'noodles',
  });
  const placeIntent = insertPlace(h, {
    lat: SOCIAL_ORIGIN.lat,
    lng: SOCIAL_ORIGIN.lng,
    category: 'drink',
    townId,
  });
  const placeBlocked = insertPlace(h, {
    lat: SOCIAL_ORIGIN.lat,
    lng: SOCIAL_ORIGIN.lng,
    category: 'snack',
  });

  addFriend(h, viewer, friend);
  addFriend(h, viewer, mockFriend);
  addFriend(h, viewer, blockedFriend);
  addBlock(h, viewer, blockedFriend);

  const today = taipeiDay(MON_NOW);
  addVisit(h, {
    userId: friend,
    placeId: placeFriends,
    visitDay: addDays(today, -3),
    countedAt: MON_NOW - 3 * DAY_MS,
  });
  addVisit(h, {
    userId: mockFriend,
    placeId: placeFriends,
    visitDay: addDays(today, -1),
    countedAt: MON_NOW - DAY_MS,
    isMock: true,
  });
  addVisit(h, {
    userId: friend,
    placeId: placeMeal,
    visitDay: addDays(today, -1),
    countedAt: MON_NOW - DAY_MS,
  });
  addVisit(h, {
    userId: blockedFriend,
    placeId: placeBlocked,
    visitDay: today,
    countedAt: MON_NOW - 60_000,
  });

  const meetAt = MON_NOW + 30 * 60_000;
  addMeal(h, {
    hostUserId: friend,
    placeId: placeMeal,
    meetAt,
    members: [friend, stranger, intentUserA],
  });
  addMeal(h, {
    hostUserId: stranger,
    placeId: placeOpen,
    meetAt,
    openToNearby: true,
    members: [stranger, intentUserB],
  });
  addMeal(h, {
    hostUserId: stranger,
    placeId: placeHidden,
    meetAt,
    members: [stranger, intentUserB],
  });

  for (const userId of [intentUserA, intentUserB, blockedFriend, persona]) {
    addIntent(h, { userId, foodKey: 'drink', untilAt: MON_NOW + 60 * 60_000 });
  }

  async function socialMap(userId: string | null) {
    const result = await callerFor(h, userId, MON_NOW).places.nearby({
      lat: SOCIAL_ORIGIN.lat,
      lng: SOCIAL_ORIGIN.lng,
      radiusM: 800,
      limit: 50,
    });
    return new Map(result.items.map((item) => [item.id, item.social]));
  }

  it('joins the friend stamp, visible meal and nearby-intent parts', async () => {
    const social = await socialMap(viewer);
    expect(social.get(placeFriends)).toBe(`${nameOf(h, mockFriend)} 上週來過`);
    expect(social.get(placeMeal)).toBe(
      `${nameOf(h, friend)} 上週來過 · 3 人想約飯 ${formatHHMM(taipeiMinute(meetAt))}`,
    );
    expect(social.get(placeOpen)).toBe(`2 人想約飯 ${formatHHMM(taipeiMinute(meetAt))}`);
    expect(social.get(placeHidden)).toBeNull();
    expect(social.get(placeIntent)).toBe('附近 3 人想約飯');
    expect(social.get(placeBlocked)).toBeNull();
  });

  it('excludes personas when 示範資料 is off', async () => {
    h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(viewer);
    const social = await socialMap(viewer);
    expect(social.get(placeFriends)).toBe(`${nameOf(h, friend)} 上週來過`);
    expect(social.get(placeIntent)).toBe('附近 2 人想約飯');
    expect(social.get(placeMeal)).toBe(
      `${nameOf(h, friend)} 上週來過 · 3 人想約飯 ${formatHHMM(taipeiMinute(meetAt))}`,
    );
  });

  it('returns no social line for an anonymous viewer', async () => {
    const social = await socialMap(null);
    for (const value of social.values()) expect(value).toBeNull();
  });
});

function nameOf(h: DbHandle, userId: string): string {
  const row = h.sqlite
    .prepare('SELECT display_name FROM profiles WHERE user_id = ?')
    .get(userId) as { display_name: string };
  return row.display_name;
}

// ---------------------------------------------------------------------------
// picks
// ---------------------------------------------------------------------------

interface RefPickPlace extends RefPlace {
  rating: number | null;
  ratingCount: number | null;
  bitmap: Uint8Array | null;
}

function loadRefPickPlaces(h: DbHandle): RefPickPlace[] {
  return loadRefPlaces(h).map((place) => ({
    ...place,
    rating: null,
    ratingCount: null,
    bitmap: place.hours === null ? null : expandWeek(place.hours),
  }));
}

function refOpenRange(place: RefPickPlace, now: number, fromMin: number, endMin: number): boolean {
  if (place.bitmap === null) return false;
  const base = taipeiWeekday(now) * 1440 + fromMin;
  for (let offset = 0; offset < endMin - fromMin; offset += 1) {
    if (place.bitmap[(base + offset) % 10080] === 1) return true;
  }
  return false;
}

function refSlot(minute: number): { slot: string; endMin: number } {
  if (minute >= 300 && minute < 630) return { slot: 'breakfast', endMin: 630 };
  if (minute >= 630 && minute < 840) return { slot: 'lunch', endMin: 840 };
  if (minute >= 840 && minute < 1020) return { slot: 'afternoon', endMin: 1020 };
  if (minute >= 1020 && minute < 1260) return { slot: 'dinner', endMin: 1260 };
  return { slot: 'late', endMin: minute >= 1260 ? 1740 : 300 };
}

/** rating × log10(1 + count), the §13 cold-start score. */
function refColdScore(rating: number | null, ratingCount: number | null): number {
  if (rating === null || ratingCount === null) return 0;
  return rating * Math.log10(1 + ratingCount);
}

interface RefPicksContext {
  places: RefPickPlace[];
  meta: Map<string, { rating: number | null; ratingCount: number | null; score: number }>;
}

/** Loads the picks reference rows once; the 60 instants reuse the bitmaps. */
function loadRefPicksContext(h: DbHandle): RefPicksContext {
  const places = loadRefPickPlaces(h);
  const rows = h.sqlite
    .prepare(
      `SELECT p.id, p.rating, p.rating_count, s.score
         FROM places p LEFT JOIN place_stats s ON s.place_id = p.id
        WHERE p.status = 'active'`,
    )
    .all() as Array<Record<string, unknown>>;
  const meta = new Map(
    rows.map((row) => [
      row['id'] as string,
      {
        rating: row['rating'] as number | null,
        ratingCount: row['rating_count'] as number | null,
        score: (row['score'] as number | null) ?? 0,
      },
    ]),
  );
  return { places, meta };
}

function refPicks(ctx: RefPicksContext, now: number) {
  const { places, meta } = ctx;
  const minute = taipeiMinute(now);
  const slot = refSlot(minute);
  const candidates: Array<RefPickPlace & { distanceM: number; score: number }> = [];
  for (const place of places) {
    const distanceM = haversineM(PICK_ORIGIN, { lat: place.lat, lng: place.lng });
    if (distanceM > 1200) continue;
    if (!refOpenRange(place, now, minute, slot.endMin)) continue;
    const info = meta.get(place.id);
    const rating = info?.rating ?? null;
    const ratingCount = info?.ratingCount ?? null;
    candidates.push({ ...place, rating, ratingCount, distanceM, score: info?.score ?? 0 });
  }
  const cold = candidates.length < 5;
  const maxCold = cold
    ? candidates.reduce(
        (max, place) => Math.max(max, refColdScore(place.rating, place.ratingCount)),
        0,
      )
    : 0;
  const scored = candidates.map((place) => {
    const revisit = cold
      ? maxCold > 0
        ? refColdScore(place.rating, place.ratingCount) / maxCold
        : 0
      : place.score;
    const rating = place.rating === null ? 0 : place.rating / 5;
    const walk = Math.min(1, walkMinutes(place.distanceM) / 20);
    return {
      id: place.id,
      category: place.category,
      score: 0.6 * revisit + 0.25 * rating - 0.15 * walk,
    };
  });
  scored.sort((a, b) => (a.score === b.score ? (a.id < b.id ? -1 : 1) : b.score - a.score));
  const picked: typeof scored = [];
  const seen = new Set<string>();
  for (const entry of scored) {
    if (seen.has(entry.category)) continue;
    seen.add(entry.category);
    picked.push(entry);
    if (picked.length >= 4) break;
  }
  return { cold, slot: slot.slot, picked };
}

describe('places.picks', () => {
  it('matches the §15 reference over 60 seeded instants and respects every boundary', async () => {
    const h = sharedMockDb();
    const pctx = loadRefPicksContext(h);
    const byId = new Map(pctx.places.map((place) => [place.id, place]));
    const rng = mulberry32(0x7069636b);
    for (let index = 0; index < 60; index += 1) {
      const dayOffset = Math.floor(rng() * 7);
      const minute = Math.floor(rng() * 1440);
      const day = addDays('2026-12-07', dayOffset);
      const now = taipeiTimeAt(day, minute);
      const caller = callerFor(h, null, now);
      const result = await caller.places.picks({ lat: PICK_ORIGIN.lat, lng: PICK_ORIGIN.lng });
      const ref = refPicks(pctx, now);
      expect(result.slot, `slot at ${day} ${minute}`).toBe(ref.slot);
      expect(result.items.length).toBeLessThanOrEqual(4);
      expect(result.header).toBe(ref.cold ? '依評分' : '依再訪率');
      expect(result.items.map((item) => item.place.id)).toEqual(ref.picked.map((row) => row.id));
      const cuisines = new Set(result.items.map((item) => item.place.category));
      expect(cuisines.size).toBe(result.items.length);
      for (const item of result.items) {
        expect(item.place.distanceM).toBeLessThanOrEqual(1200);
        const place = byId.get(item.place.id);
        expect(place, 'picked place exists').toBeDefined();
        if (place !== undefined) {
          expect(
            refOpenRange(place, now, taipeiMinute(now), refSlot(taipeiMinute(now)).endMin),
          ).toBe(true);
        }
      }
    }
  });

  it('uses a friend meal time as the hint, else 今晚 for late-open, else 今天', async () => {
    const h = newDb({ mock: false });
    const townId = (h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string }).id;
    const viewer = createUserWithProfile(h.sqlite);
    const friend = createUserWithProfile(h.sqlite);
    ensureProfileTown(h, viewer, townId);
    ensureProfileTown(h, friend, townId);
    addFriend(h, viewer, friend);

    const mealPlace = insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'ramen',
    });
    const latePlace = insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'dessert',
      hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        openMin: 11 * 60,
        closeMin: 1440,
      })),
    });
    const lunchOnly = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      openMin: 8 * 60,
      closeMin: 14 * 60,
    }));
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'bento',
      hours: lunchOnly,
    });
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'breakfast',
      hours: lunchOnly,
    });
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'curry',
      hours: lunchOnly,
    });
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'drink',
      hours: lunchOnly,
    });

    const now = taipeiTimeAt('2026-12-07', 12 * 60 + 8);
    const meetAt = now + 30 * 60_000;
    addMeal(h, {
      hostUserId: friend,
      placeId: mealPlace,
      meetAt,
      members: [friend, viewer],
    });
    const caller = callerFor(h, viewer, now);
    const result = await caller.places.picks({ lat: PICK_ORIGIN.lat, lng: PICK_ORIGIN.lng });
    const hints = new Map(result.items.map((item) => [item.place.id, item.hint]));
    expect(hints.get(mealPlace)).toBe(formatHHMM(taipeiMinute(meetAt)));
    expect(hints.get(latePlace)).toBe('今晚');
    for (const [id, hint] of hints) {
      if (id !== mealPlace && id !== latePlace) expect(hint).toBe('今天');
    }
  });

  it('uses 依評分 and cold-start scores with fewer than 5 eligible places', async () => {
    const h = newDb({ mock: false });
    const now = taipeiTimeAt('2026-12-07', 12 * 60 + 8);
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'ramen',
      rating: 4.2,
      ratingCount: 100,
    });
    insertPlace(h, {
      lat: PICK_ORIGIN.lat,
      lng: PICK_ORIGIN.lng,
      category: 'curry',
      rating: 4.8,
      ratingCount: 100,
    });
    const caller = callerFor(h, null, now);
    const result = await caller.places.picks({ lat: PICK_ORIGIN.lat, lng: PICK_ORIGIN.lng });
    expect(result.header).toBe('依評分');
    expect(result.items).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// favorite / report
// ---------------------------------------------------------------------------

describe('places.favorite and places.report', () => {
  it('favorites idempotently, unfavorites idempotently and rejects unknown ids', async () => {
    const h = newDb({ mock: false });
    const viewer = createUserWithProfile(h.sqlite);
    const placeId = insertPlace(h, { lat: FAR.lat, lng: FAR.lng });
    const caller = callerFor(h, viewer, MON_NOW);

    await caller.places.favorite({ id: placeId, on: true });
    await caller.places.favorite({ id: placeId, on: true });
    await expect(caller.places.favorites()).resolves.toMatchObject({
      items: [expect.objectContaining({ id: placeId })],
    });
    expect((h.sqlite.prepare('SELECT COUNT(*) AS c FROM favorites').get() as { c: number }).c).toBe(
      1,
    );
    await caller.places.favorite({ id: placeId, on: false });
    await caller.places.favorite({ id: placeId, on: false });
    await expect(caller.places.favorites()).resolves.toMatchObject({ items: [] });
    expect((h.sqlite.prepare('SELECT COUNT(*) AS c FROM favorites').get() as { c: number }).c).toBe(
      0,
    );

    await expect(
      caller.places.favorite({ id: '01901234-5678-7abc-8def-0123456789ab', on: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      callerFor(h, null, MON_NOW).places.favorite({ id: placeId, on: true }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(callerFor(h, null, MON_NOW).places.favorites()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('updates the note of a second open report instead of adding a row', async () => {
    const h = newDb({ mock: false });
    const viewer = createUserWithProfile(h.sqlite);
    const placeId = insertPlace(h, { lat: FAR.lat, lng: FAR.lng });
    const caller = callerFor(h, viewer, MON_NOW);

    await caller.places.report({ id: placeId, kind: 'hours_wrong', note: 'first' });
    await caller.places.report({ id: placeId, kind: 'hours_wrong', note: 'second' });
    const rows = h.sqlite
      .prepare('SELECT kind, note, status FROM place_reports WHERE place_id = ?')
      .all(placeId) as Array<Record<string, string>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'hours_wrong', note: 'second', status: 'open' });

    await caller.places.report({ id: placeId, kind: 'closed', note: 'closed' });
    expect(
      (h.sqlite.prepare('SELECT COUNT(*) AS c FROM place_reports').get() as { c: number }).c,
    ).toBe(2);

    await expect(
      caller.places.report({ id: '01901234-5678-7abc-8def-0123456789ab', kind: 'other' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      callerFor(h, null, MON_NOW).places.report({ id: placeId, kind: 'other' }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('places.nearby sorts, total and crowd tags', () => {
  const ORIGIN = { lat: 24.957, lng: 121.245 };

  function addTagVotes(h: DbHandle, placeId: string, tagKey: string, count: number): void {
    for (let index = 0; index < count; index += 1) {
      const userId = createUserWithProfile(h.sqlite);
      insertRow(h.sqlite, 'place_tag_votes', {
        place_id: placeId,
        tag_key: tagKey,
        user_id: userId,
        created_at: MON_NOW,
      });
    }
  }

  function sortDb() {
    const h = newDb({ mock: false });
    const near = insertPlace(h, {
      name: '排序近店',
      lat: ORIGIN.lat + 0.001,
      lng: ORIGIN.lng,
      priceMin: 500,
      priceMax: 600,
      score: 0.1,
      visitors: 100,
      revisitRate: 0.9,
    });
    const mid = insertPlace(h, {
      name: '排序中店',
      lat: ORIGIN.lat + 0.005,
      lng: ORIGIN.lng,
      priceMin: 80,
      priceMax: 100,
      score: 0.9,
      visitors: 50,
      revisitRate: 0.2,
    });
    const zeroRevisit = insertPlace(h, {
      name: '排序零再訪店',
      lat: ORIGIN.lat + 0.008,
      lng: ORIGIN.lng,
      priceMin: 150,
      priceMax: 200,
      score: 0.5,
      visitors: 20,
      revisitRate: 0,
    });
    const farUnknown = insertPlace(h, {
      name: '排序未知店',
      lat: ORIGIN.lat + 0.012,
      lng: ORIGIN.lng,
      priceMin: null,
      priceMax: null,
    });
    return { h, near, mid, zeroRevisit, farUnknown };
  }

  const idsOf = (items: ReadonlyArray<{ id: string }>): string[] => items.map((item) => item.id);

  it('distance sort orders the whole set, pages by cursor and reports total', async () => {
    const { h, near, mid, zeroRevisit, farUnknown } = sortDb();
    const caller = callerFor(h, null, MON_NOW);

    const first = await caller.places.nearby({ ...ORIGIN, sort: 'distance', limit: 2 });
    expect(idsOf(first.items)).toEqual([near, mid]);
    expect(first.total).toBe(4);
    expect(first.nextCursor).not.toBeNull();

    const second = await caller.places.nearby({
      ...ORIGIN,
      sort: 'distance',
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(idsOf(second.items)).toEqual([zeroRevisit, farUnknown]);
    expect(second.total).toBe(4);
    expect(second.nextCursor).toBeNull();
  });

  it('revisit sort puts known rates first and unknown last', async () => {
    const { h, near, mid, zeroRevisit, farUnknown } = sortDb();
    const caller = callerFor(h, null, MON_NOW);

    const result = await caller.places.nearby({ ...ORIGIN, sort: 'revisit', limit: 50 });
    expect(idsOf(result.items)).toEqual([near, mid, zeroRevisit, farUnknown]);
    expect(result.total).toBe(4);
  });

  it('price sort ascends by priceMax with unknown prices last', async () => {
    const { h, near, mid, zeroRevisit, farUnknown } = sortDb();
    const caller = callerFor(h, null, MON_NOW);

    const result = await caller.places.nearby({ ...ORIGIN, sort: 'price', limit: 50 });
    expect(idsOf(result.items)).toEqual([mid, zeroRevisit, near, farUnknown]);
    expect(result.total).toBe(4);
  });

  it('recommended keeps the open-bucket then score order', async () => {
    const { h, near, mid, zeroRevisit, farUnknown } = sortDb();
    const caller = callerFor(h, null, MON_NOW);

    const result = await caller.places.nearby({ ...ORIGIN, limit: 50 });
    expect(idsOf(result.items)).toEqual([mid, zeroRevisit, near, farUnknown]);
  });

  it('rejects a cursor minted for another sort', async () => {
    const { h } = sortDb();
    const caller = callerFor(h, null, MON_NOW);
    const first = await caller.places.nearby({ ...ORIGIN, sort: 'distance', limit: 2 });
    await expect(
      caller.places.nearby({
        ...ORIGIN,
        sort: 'revisit',
        limit: 2,
        cursor: first.nextCursor ?? undefined,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('total counts every match, not the loaded page', async () => {
    const h = newDb({ mock: false });
    insertPlace(h, { lat: ORIGIN.lat + 0.001, lng: ORIGIN.lng, category: 'ramen' });
    insertPlace(h, { lat: ORIGIN.lat + 0.002, lng: ORIGIN.lng, category: 'ramen' });
    insertPlace(h, { lat: ORIGIN.lat + 0.003, lng: ORIGIN.lng, category: 'ramen' });
    insertPlace(h, { lat: ORIGIN.lat + 0.004, lng: ORIGIN.lng, category: 'noodles' });
    const caller = callerFor(h, null, MON_NOW);

    const page = await caller.places.nearby({ ...ORIGIN, cuisines: ['ramen'], limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('tags filter requires every tag at the three-vote threshold', async () => {
    const h = newDb({ mock: false });
    const tagged = insertPlace(h, { lat: ORIGIN.lat + 0.001, lng: ORIGIN.lng });
    const thin = insertPlace(h, { lat: ORIGIN.lat + 0.002, lng: ORIGIN.lng });
    insertPlace(h, { lat: ORIGIN.lat + 0.003, lng: ORIGIN.lng });
    addTagVotes(h, tagged, 'socket', 3);
    addTagVotes(h, tagged, 'long_stay', 3);
    addTagVotes(h, thin, 'socket', 2);
    const caller = callerFor(h, null, MON_NOW);

    const socketOnly = await caller.places.nearby({ ...ORIGIN, tags: ['socket'], limit: 50 });
    expect(idsOf(socketOnly.items)).toEqual([tagged]);
    expect(socketOnly.total).toBe(1);

    const both = await caller.places.nearby({
      ...ORIGIN,
      tags: ['socket', 'long_stay'],
      limit: 50,
    });
    expect(idsOf(both.items)).toEqual([tagged]);

    const missing = await caller.places.nearby({
      ...ORIGIN,
      tags: ['socket', 'group_ok'],
      limit: 50,
    });
    expect(missing.items).toEqual([]);
    expect(missing.total).toBe(0);
  });
});
