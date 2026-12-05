/**
 * The deterministic mock world seed (§20.1): places, personas and 180 days of
 * counted visits. `seedBase` must run first. Places are implemented in WP2.1;
 * worker B fills in personas, history and place stats.
 */
import {
  createIdFactory,
  fixedClock,
  haversineM,
  mulberry32,
  normalizeHours,
  type CuisineKey,
  type LatLng,
  type Rng,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { DbHandle } from '../db';
import { placeHours, places, towns } from '../db/schema';
import { TOWN, TOWN_SPOTS, TOWN_ZONES } from '../../seed/town';
import { searchInitials, searchName } from '../places/search-index';
import {
  buildMockPlaceCatalog,
  type AnchorKey,
  type MockPlaceSpec,
} from '../../seed/mock-places-catalog';

/** Default RNG seed for the mock world. */
export const MOCK_SEED: number = 0x6d6f636b; // "mock"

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

/** Seeds the 140 mock places and their opening hours. */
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

  h.db.transaction((tx) => {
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

    // TODO(worker B): seed mock personas (friends, strangers, history personas).
    // TODO(worker B): seed 180 days of counted persona visits.
    // TODO(worker B): write place_stats for every mock place.
  });
}
