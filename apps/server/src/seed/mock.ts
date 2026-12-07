/**
 * The deterministic mock world seed (§20.1): places, personas, 180 days of
 * counted visits and their place stats. `seedBase` must run first.
 */
import {
  DWELL_MS,
  MINUTE_MS,
  addDays,
  createIdFactory,
  fixedClock,
  haversineM,
  mulberry32,
  normalizeHours,
  taipeiTimeAt,
  type CuisineKey,
  type LatLng,
  type Rng,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { DbHandle } from '../db';
import {
  mealMembers,
  meals,
  mockPersonas,
  placeHours,
  placeStats,
  places,
  profileTasteTags,
  profiles,
  towns,
  users,
} from '../db/schema';
import { computePlaceStats } from '../stats/revisit';
import { TOWN, TOWN_SPOTS, TOWN_ZONES } from '../../seed/town';
import { searchInitials, searchName } from '../places/search-index';
import {
  buildMockPlaceCatalog,
  type AnchorKey,
  type MockPlaceSpec,
} from '../../seed/mock-places-catalog';
import { buildPersonaSeeds, cuisineWeightsFor, type PersonaSeed } from '../../seed/mock-personas';
import {
  V5_HISTORY_TARGETS,
  planMockHistory,
  type HistoryPersona,
  type HistoryPlace,
} from '../mock/history';

/** Default RNG seed for the mock world. */
export const MOCK_SEED: number = 0x6d6f636b; // "mock"

/** Rows per multi-row insert, under SQLite's bound-variable limit. */
const MEAL_BATCH_ROWS = 200;

interface PlacedAnchor {
  lat: number;
  lng: number;
  street: string;
}

interface MockPlacesFile {
  anchors: Record<AnchorKey, PlacedAnchor>;
  slots: PlacedAnchor[];
}

const MOCK_PLACES_PATH = fileURLToPath(new URL('../../seed/mock-places.json', import.meta.url));

function readMockPlaces(): MockPlacesFile {
  return JSON.parse(readFileSync(MOCK_PLACES_PATH, 'utf8')) as MockPlacesFile;
}

/** Denser slots for the categories the v5 map piles around the night market. */
const NIGHT_MARKET = TOWN_ZONES[0];
const SCHOOL_GATE = TOWN_SPOTS[0];

function slotScore(category: CuisineKey, slot: PlacedAnchor): number {
  const point: LatLng = { lat: slot.lat, lng: slot.lng };
  if (category === 'snack' || category === 'dessert' || category === 'drink') {
    const distance = haversineM(point, NIGHT_MARKET);
    const inside = distance <= NIGHT_MARKET.radiusM ? 0 : 10_000 + distance;
    return inside;
  }
  if (category === 'breakfast') return haversineM(point, SCHOOL_GATE);
  return 0;
}

function assignPositions(
  specs: readonly MockPlaceSpec[],
  file: MockPlacesFile,
  rng: Rng,
): Array<{ spec: MockPlaceSpec; position: LatLng; address: string | null }> {
  const used = new Set<number>();
  return specs.map((spec) => {
    if (spec.anchor !== undefined) {
      const anchor = file.anchors[spec.anchor];
      if (anchor === undefined) throw new Error(`missing anchor: ${spec.anchor}`);
      return {
        spec,
        position: { lat: anchor.lat, lng: anchor.lng },
        address: spec.address,
      };
    }

    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    file.slots.forEach((slot, index) => {
      if (used.has(index)) return;
      const score = slotScore(spec.category, slot);
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    if (bestIndex < 0) throw new Error('mock-places.json has too few slots');
    used.add(bestIndex);
    const slot = file.slots[bestIndex];
    if (slot === undefined) throw new Error('mock-places.json has too few slots');
    const house = 1 + Math.floor(rng() * 300);
    const street = slot.street.trim() === '' ? TOWN.short : slot.street;
    return {
      spec,
      position: { lat: slot.lat, lng: slot.lng },
      address: `${street} ${house} 號`,
    };
  });
}

interface StreetPoint {
  lat: number;
  lng: number;
}

interface StreetsFile {
  ways: Array<{ coords: Array<[number, number]> }>;
}

const STREETS_PATH = fileURLToPath(new URL('../../seed/streets.json', import.meta.url));

/** Every vertex of the committed street polylines, as persona home points. */
function readStreetPoints(): StreetPoint[] {
  const file = JSON.parse(readFileSync(STREETS_PATH, 'utf8')) as StreetsFile;
  const points: StreetPoint[] = [];
  for (const way of file.ways) {
    for (const [lat, lng] of way.coords) points.push({ lat, lng });
  }
  if (points.length === 0) throw new Error('seed/streets.json has no coordinates');
  return points;
}

/** The deterministic behaviour knobs stored in `mock_personas.habits`. */
function habitsFor(
  seed: PersonaSeed,
  cuisineWeights: Record<CuisineKey, number>,
  rng: Rng,
): Record<string, unknown> {
  const activeStart = 6 * 60 + Math.floor(rng() * 4) * 30;
  const activeEnd = 21 * 60 + Math.floor(rng() * 4) * 60;
  return {
    cuisineWeights,
    activeHours: [activeStart, activeEnd],
    paceMps: Number((0.8 + rng() * 0.7).toFixed(2)),
    visitsPerWeek: 1 + Math.floor(rng() * 7),
    loyalty: Number((0.3 + rng() * 0.7).toFixed(2)),
    reliability: seed.reliability,
  };
}

/** Writes users, profiles, taste tags and mock_personas in one transaction. */
function insertPersonas(
  h: DbHandle,
  opts: {
    now: number;
    townId: string;
    ids: ReturnType<typeof createIdFactory>;
    rng: Rng;
    points: readonly StreetPoint[];
  },
): HistoryPersona[] {
  const { now, townId, ids, rng, points } = opts;
  const seeds = buildPersonaSeeds();
  const personas: HistoryPersona[] = [];

  h.db.transaction((tx) => {
    const userRows: Array<typeof users.$inferInsert> = [];
    const profileRows: Array<typeof profiles.$inferInsert> = [];
    const personaRows: Array<typeof mockPersonas.$inferInsert> = [];
    const tagRows: Array<typeof profileTasteTags.$inferInsert> = [];

    for (const seed of seeds) {
      const userId = ids.next();
      const point = points[Math.floor(rng() * points.length)];
      if (point === undefined) throw new Error('seed/streets.json has no coordinates');
      const cuisineWeights = cuisineWeightsFor(seed.tasteTags);
      const habits = habitsFor(seed, cuisineWeights, rng);

      userRows.push({
        id: userId,
        phoneE164: null,
        role: 'user',
        status: 'active',
        isMock: true,
        adultConfirmedAt: now,
        createdAt: now,
        deletedAt: null,
      });
      profileRows.push({
        userId,
        displayName: seed.displayName,
        handle: seed.handle,
        species: seed.species,
        colour: seed.colour,
        hat: seed.hat,
        acc: seed.acc,
        budgetBand: seed.budgetBand,
        visibility: 'anon',
        townId,
        homeLat: point.lat,
        homeLng: point.lng,
        totalXp: 0,
        bitesBalance: 0,
        titleKey: seed.titleKey,
        mockVisible: true,
        onboardingDoneAt: now,
        updatedAt: now,
        createdAt: now,
      });
      personaRows.push({
        userId,
        kind: seed.kind,
        habits,
        homeLat: point.lat,
        homeLng: point.lng,
        createdAt: now,
      });
      seed.tasteTags.forEach((tagKey, position) => {
        tagRows.push({ userId, tagKey, position, createdAt: now });
      });
      personas.push({ userId, cuisineWeights });
    }

    tx.insert(users).values(userRows).run();
    tx.insert(profiles).values(profileRows).run();
    tx.insert(mockPersonas).values(personaRows).run();
    tx.insert(profileTasteTags).values(tagRows).run();
  });

  return personas;
}

/** Seeds the 140 mock places, their hours, personas, history and stats. */
export function seedMock(h: DbHandle, opts: { now: number; seed?: number }): void {
  const { now } = opts;
  const seed = opts.seed ?? MOCK_SEED;

  const townRows = h.db.select({ id: towns.id }).from(towns).where(eq(towns.slug, TOWN.slug)).all();
  const townId = townRows[0]?.id;
  if (townId === undefined) throw new Error('seedBase must run before seedMock');

  const existing = h.db
    .select({ id: places.id })
    .from(places)
    .where(eq(places.isMock, true))
    .limit(1)
    .all();
  if (existing.length > 0) throw new Error('mock places already exist');

  const ids = createIdFactory(fixedClock(now), mulberry32(seed));
  const rng = mulberry32(seed);
  const specs = buildMockPlaceCatalog(rng);
  const placed = assignPositions(specs, readMockPlaces(), rng);

  const rows = placed.map(({ spec, position, address }, index) => ({
    id: ids.next(),
    townId,
    name: spec.name,
    category: spec.category,
    lat: position.lat,
    lng: position.lng,
    address,
    priceMin: spec.priceMin,
    priceMax: spec.priceMax,
    phone: `03-0000-${String(index).padStart(4, '0')}`,
    website: `https://example.invalid/bitemap/mock/${index + 1}`,
    source: 'mock' as const,
    createdBy: null,
    rating: spec.rating,
    ratingCount: spec.ratingCount,
    ratingSource: 'mock' as const,
    osmType: null,
    osmId: null,
    googlePlaceId: null,
    hoursSource: 'mock' as const,
    hoursRaw: {},
    hoursCheckedAt: now,
    status: 'active' as const,
    why: spec.why,
    searchName: searchName(spec.name),
    searchInitials: searchInitials(spec.name),
    isMock: true,
    updatedAt: now,
    createdAt: now,
  }));

  h.db.transaction((tx) => {
    tx.insert(places).values(rows).run();

    const hourRows = rows.flatMap((row, index) => {
      const spec = placed[index]?.spec;
      if (spec === undefined) return [];
      return normalizeHours(spec.hours).map((interval) => ({
        placeId: row.id,
        weekday: interval.weekday,
        openMin: interval.openMin,
        closeMin: interval.closeMin,
        createdAt: now,
      }));
    });
    tx.insert(placeHours).values(hourRows).run();
  });

  const personas = insertPersonas(h, {
    now,
    townId,
    ids,
    rng,
    points: readStreetPoints(),
  });

  const historyPlaces: HistoryPlace[] = rows.map((row, index) => {
    const spec = placed[index]?.spec;
    if (spec === undefined) throw new Error('mock place spec is missing');
    return { placeId: row.id, category: spec.category, hours: spec.hours };
  });

  const placeIdByName = new Map(rows.map((row) => [row.name, row.id]));
  const targets = V5_HISTORY_TARGETS.map((target) => {
    const placeId = placeIdByName.get(target.name);
    if (placeId === undefined) throw new Error(`missing v5 place ${target.name}`);
    return { placeId, visitors: target.visitors, revisit: target.revisit };
  });

  const planned = planMockHistory({ now, rng, personas, places: historyPlaces, targets });
  const placeById = new Map(rows.map((row) => [row.id, row]));
  const mealIds = planned.meals.map(() => ids.next());
  const mealIdAt = (index: number): string => {
    const id = mealIds[index];
    if (id === undefined) throw new Error('missing meal id');
    return id;
  };

  h.db.transaction((tx) => {
    if (planned.meals.length > 0) {
      const mealRows = planned.meals.map((meal, index) => {
        const place = placeById.get(meal.placeId);
        if (place === undefined) throw new Error(`missing mock place ${meal.placeId}`);
        const dayEnd = taipeiTimeAt(addDays(meal.visitDay, 1), 0);
        const doneAt = Math.min(meal.meetAt + DWELL_MS, dayEnd - 1);
        return {
          id: mealIdAt(index),
          hostUserId: meal.hostUserId,
          title: `${place.name}一起吃`,
          meetAt: meal.meetAt,
          meetLat: place.lat,
          meetLng: place.lng,
          meetLabel: place.name,
          meetSpotId: null,
          mode: 'fixed' as const,
          placeId: meal.placeId,
          state: 'done' as const,
          budgetMax: null,
          openToNearby: false,
          approvalRequired: false,
          womenOnly: false,
          sameSchoolOnly: false,
          capacity: meal.memberUserIds.length,
          deckRound: 1,
          decidedAt: meal.meetAt - 10 * MINUTE_MS,
          decisionKind: 'fixed' as const,
          rouletteSeed: null,
          spinStartAt: null,
          doneAt,
          isMock: true,
          updatedAt: doneAt,
          version: 1,
          createdAt: meal.meetAt - 20 * MINUTE_MS,
        };
      });
      for (let offset = 0; offset < mealRows.length; offset += MEAL_BATCH_ROWS) {
        tx.insert(meals)
          .values(mealRows.slice(offset, offset + MEAL_BATCH_ROWS))
          .run();
      }

      const memberRows = planned.meals.flatMap((meal, index) =>
        meal.memberUserIds.map((userId, position) => {
          const joinedAt = meal.meetAt - (position === 0 ? 20 : 15) * MINUTE_MS;
          return {
            mealId: mealIdAt(index),
            memberKey: `u:${userId}`,
            userId,
            guestId: null,
            role: position === 0 ? ('host' as const) : ('member' as const),
            status: 'joined' as const,
            joinedAt,
            swipeDoneAt: null,
            etaMin: null,
            etaAt: null,
            arrivedAt: meal.meetAt,
            arrivalMethod: 'gps' as const,
            createdAt: joinedAt,
          };
        }),
      );
      for (let offset = 0; offset < memberRows.length; offset += MEAL_BATCH_ROWS) {
        tx.insert(mealMembers)
          .values(memberRows.slice(offset, offset + MEAL_BATCH_ROWS))
          .run();
      }
    }

    const insertVisit = h.sqlite.prepare(
      `INSERT INTO visits (
         id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
         status, method, meal_id, comment, comment_at, comment_hidden, spoofed,
         is_mock, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const visit of planned.visits) {
      insertVisit.run(
        ids.next(),
        visit.userId,
        visit.placeId,
        visit.visitDay,
        visit.arrivedAt,
        visit.pressedAt,
        visit.countedAt,
        'counted',
        'auto',
        visit.mealIndex === null ? null : (mealIds[visit.mealIndex] ?? null),
        visit.comment,
        visit.commentAt,
        0,
        0,
        1,
        visit.createdAt,
      );
    }
  });

  const statsVisits = planned.visits.map((visit) => ({
    userId: visit.userId,
    placeId: visit.placeId,
    visitDay: visit.visitDay,
    countedAt: visit.countedAt,
    mealId: visit.mealIndex === null ? null : (mealIds[visit.mealIndex] ?? null),
  }));
  const allPlaceIds = rows.map((row) => row.id);
  const stats = computePlaceStats(statsVisits, now, allPlaceIds);

  h.db
    .insert(placeStats)
    .values(
      [...stats.values()].map((row) => ({
        placeId: row.placeId,
        visitors180d: row.visitors,
        returners180d: row.returners,
        revisitRate: row.revisitRate ?? 0,
        score: row.score,
        stamps7d: row.stamps7d,
        soloShare: row.soloShare ?? 0,
        updatedAt: now,
        createdAt: now,
      })),
    )
    .run();
}
