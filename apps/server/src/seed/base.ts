import { ITEM_CATALOG, createIdFactory, fixedClock, mulberry32 } from '@bitemap/shared';
import type { CuisineKey } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { items, placeHours, places, schools, towns, townSpots, townZones } from '../db/schema';
import { BASE_SEED, BASE_SEED_NOW_MS, SCHOOL, TOWN, TOWN_SPOTS, TOWN_ZONES } from '../../seed/town';

/** The unlock rule without `kind`, which is stored in its own column. */
function unlockParam(
  unlock: (typeof ITEM_CATALOG)[number]['unlock'],
): Record<string, number | string> | null {
  if (unlock === null) return null;
  if (unlock.kind === 'cuisine_stamps') return { count: unlock.count, cuisine: unlock.cuisine };
  if (unlock.kind === 'level') return { level: unlock.level };
  return { count: unlock.count };
}

/** Town 中原大學, its spots and zones, the school, and the wardrobe item catalog. */
export function seedBase(h: DbHandle): void {
  const ids = createIdFactory(fixedClock(BASE_SEED_NOW_MS), mulberry32(BASE_SEED));
  const townId = ids.next();

  h.db
    .insert(towns)
    .values({
      id: townId,
      slug: TOWN.slug,
      name: TOWN.name,
      short: TOWN.short,
      districtLabel: TOWN.districtLabel,
      centerLat: TOWN.center.lat,
      centerLng: TOWN.center.lng,
      radiusM: TOWN.radiusM,
      createdAt: BASE_SEED_NOW_MS,
    })
    .run();

  h.db
    .insert(townSpots)
    .values(
      TOWN_SPOTS.map((spot, sort) => ({
        id: ids.next(),
        townId,
        name: spot.name,
        lat: spot.lat,
        lng: spot.lng,
        sort,
        createdAt: BASE_SEED_NOW_MS,
      })),
    )
    .run();

  h.db
    .insert(townZones)
    .values(
      TOWN_ZONES.map((zone) => ({
        id: ids.next(),
        townId,
        name: zone.name,
        centerLat: zone.lat,
        centerLng: zone.lng,
        radiusM: zone.radiusM,
        createdAt: BASE_SEED_NOW_MS,
      })),
    )
    .run();

  h.db
    .insert(schools)
    .values({
      id: ids.next(),
      name: SCHOOL.name,
      emailDomain: SCHOOL.emailDomain,
      createdAt: BASE_SEED_NOW_MS,
    })
    .run();

  seedItemCatalog(h);
}

/**
 * The wardrobe catalog is static reference data (no generated ids): any DB that
 * can grant or read owned items needs it before `user_items` rows can exist.
 */
export function seedItemCatalog(h: DbHandle): void {
  h.db
    .insert(items)
    .values(
      ITEM_CATALOG.map((item, sort) => ({
        id: item.id,
        kind: item.kind,
        key: item.key,
        nameZh: item.zh,
        priceBites: item.price,
        unlockKind: item.unlock?.kind ?? null,
        unlockParam: unlockParam(item.unlock),
        sort,
        createdAt: BASE_SEED_NOW_MS,
      })),
    )
    .run();
}

type HoursShape =
  | 'breakfast'
  | 'lunch-dinner'
  | 'late'
  | 'overnight'
  | 'all-day'
  | 'monday-closed'
  | 'no-hours'
  | 'closed';

interface FixturePlace {
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
  address: string;
  priceMin: number;
  priceMax: number;
  hoursShape: HoursShape;
}

/**
 * Eight fictional places near 校門口, each mapping to exactly one of the
 * opening-hours shapes WP2's "open now" tests need. Names and prices are
 * invented; positions sit on real streets around CYCU.
 */
const FIXTURE_PLACES: readonly FixturePlace[] = [
  {
    name: '早安中原',
    category: 'breakfast',
    lat: 24.95714,
    lng: 121.24007,
    address: '中北路 100 號',
    priceMin: 45,
    priceMax: 90,
    hoursShape: 'breakfast',
  },
  {
    name: '阿嬤便當',
    category: 'bento',
    lat: 24.9567,
    lng: 121.2405,
    address: '實踐路 12 號',
    priceMin: 80,
    priceMax: 110,
    hoursShape: 'lunch-dinner',
  },
  {
    name: '夜市鹽酥雞',
    category: 'snack',
    lat: 24.95472,
    lng: 121.24164,
    address: '實踐路 33 號',
    priceMin: 50,
    priceMax: 150,
    hoursShape: 'late',
  },
  {
    name: '夜貓麵館',
    category: 'noodles',
    lat: 24.9545,
    lng: 121.24192,
    address: '實踐路 48 號',
    priceMin: 70,
    priceMax: 120,
    hoursShape: 'overnight',
  },
  {
    name: '中原手搖',
    category: 'drink',
    lat: 24.95518,
    lng: 121.24107,
    address: '實踐路 20 號',
    priceMin: 30,
    priceMax: 70,
    hoursShape: 'all-day',
  },
  {
    name: '拉麵小町',
    category: 'ramen',
    lat: 24.95648,
    lng: 121.23948,
    address: '中北路 168 號',
    priceMin: 130,
    priceMax: 220,
    hoursShape: 'monday-closed',
  },
  {
    name: '轉角咖啡',
    category: 'coffee',
    lat: 24.95636,
    lng: 121.23961,
    address: '中北路 172 號',
    priceMin: 60,
    priceMax: 160,
    hoursShape: 'no-hours',
  },
  {
    name: '咖哩屋',
    category: 'curry',
    lat: 24.95555,
    lng: 121.24061,
    address: '實踐路 9 號',
    priceMin: 110,
    priceMax: 180,
    hoursShape: 'closed',
  },
];

function windowsFor(
  shape: HoursShape,
): Array<{ weekday: number; openMin: number; closeMin: number }> {
  const days = [0, 1, 2, 3, 4, 5, 6];
  switch (shape) {
    case 'breakfast':
      return days.map((weekday) => ({ weekday, openMin: 360, closeMin: 810 }));
    case 'lunch-dinner':
      return days.flatMap((weekday) => [
        { weekday, openMin: 660, closeMin: 840 },
        { weekday, openMin: 1020, closeMin: 1230 },
      ]);
    case 'late':
      return days.map((weekday) => ({ weekday, openMin: 1020, closeMin: 1440 }));
    case 'overnight':
      return days.map((weekday) => ({ weekday, openMin: 1080, closeMin: 1560 }));
    case 'all-day':
      return days.map((weekday) => ({ weekday, openMin: 0, closeMin: 1440 }));
    case 'monday-closed':
      return [1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        openMin: 660,
        closeMin: 840,
      }));
    case 'no-hours':
    case 'closed':
      return [];
  }
}

/** Eight fictional places with the hours shapes the fixture tests cover. */
export function seedPlacesFixture(h: DbHandle): void {
  const townRows = h.db.select({ id: towns.id }).from(towns).where(eq(towns.slug, TOWN.slug)).all();
  const townId = townRows[0]?.id;
  if (townId === undefined) throw new Error('seedBase must run before seedPlacesFixture');

  const ids = createIdFactory(fixedClock(BASE_SEED_NOW_MS), mulberry32(BASE_SEED + 1));

  const placeRows = FIXTURE_PLACES.map((place, index) => ({
    id: ids.next(),
    townId,
    name: place.name,
    category: place.category,
    lat: place.lat,
    lng: place.lng,
    address: place.address,
    priceMin: place.priceMin,
    priceMax: place.priceMax,
    phone: `03-0000-00${String(index).padStart(2, '0')}`,
    website: `https://example.invalid/bitemap/place/${index + 1}`,
    source: 'mock' as const,
    createdBy: null,
    rating: 4 + (index % 5) / 10,
    ratingCount: 10 + index,
    ratingSource: 'mock' as const,
    osmType: null,
    osmId: null,
    googlePlaceId: null,
    hoursSource: place.hoursShape === 'no-hours' ? ('none' as const) : ('mock' as const),
    hoursRaw: {},
    hoursCheckedAt: BASE_SEED_NOW_MS,
    status: place.hoursShape === 'closed' ? ('closed' as const) : ('active' as const),
    why: null,
    // Search indexing (WP2.x) fills search_initials with Bopomofo initials.
    searchName: place.name.normalize('NFKC').toLowerCase(),
    searchInitials: '',
    isMock: true,
    updatedAt: BASE_SEED_NOW_MS,
    createdAt: BASE_SEED_NOW_MS,
  }));

  h.db.insert(places).values(placeRows).run();

  const hourRows = placeRows.flatMap((row, index) => {
    const shape = FIXTURE_PLACES[index]?.hoursShape;
    if (shape === undefined) return [];
    return windowsFor(shape).map((window) => ({
      placeId: row.id,
      weekday: window.weekday,
      openMin: window.openMin,
      closeMin: window.closeMin,
      createdAt: BASE_SEED_NOW_MS,
    }));
  });
  if (hourRows.length > 0) h.db.insert(placeHours).values(hourRows).run();
}
