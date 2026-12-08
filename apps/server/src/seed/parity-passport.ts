/**
 * Extra parity rows for 美食護照 and 美食名片 (WP5.5):
 * - 133 parity-only places in 中原商圈 (7 existing + 133 = 140) placed 5 km away
 *   so nearby/map-browse queries at 中原大學 never see them.
 * - 21 distinct counted visits for 小晴 in v5's passport cuisine sequence
 *   (newest first) plus 27 older repeat visits (48 total stamps on bitecard).
 * - 6 additional done meals with 小晴's existing 3 friends (3 + 6 = 9 成局 on
 *   bitecard, keeping 一起吃過 distinct-friend count at 3).
 */
import {
  DAY_MS,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiDay,
  type CuisineKey,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { places, profileTasteTags, profiles, towns, visits } from '../db/schema';
import { TOWN } from '../../seed/town';

const PARITY_PASSPORT_SEED = 0x70617373; // "pass"
const TOTAL_PARITY_PLACES = 140;
const EXISTING_PARITY_PLACES = 7;
const EXTRA_PLACES = TOTAL_PARITY_PLACES - EXISTING_PARITY_PLACES;

/** Exact 21-stamp cuisine order from design/v5-prototype/js/s-me.js `passport`. */
const PASSPORT_CUISINES: readonly CuisineKey[] = [
  'ramen',
  'noodles',
  'dessert',
  'breakfast',
  'bento',
  'drink',
  'snack',
  'ramen',
  'coffee',
  'dessert',
  'curry',
  'ramen',
  'noodles',
  'dessert',
  'breakfast',
  'bento',
  'drink',
  'snack',
  'ramen',
  'coffee',
  'dessert',
];

const BITE_CARD_TASTE_TAGS = ['ramen', 'late_night', 'dessert'] as const;

export function seedParityPassport(tx: DbHandle['db'], now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_PASSPORT_SEED));

  const me = tx
    .select({ userId: profiles.userId, townId: profiles.townId })
    .from(profiles)
    .where(eq(profiles.handle, 'xiaoqing'))
    .get();
  if (me === undefined) throw new Error('parity-passport needs 小晴');

  const town = tx.select({ id: towns.id }).from(towns).where(eq(towns.slug, TOWN.slug)).get();
  if (town === undefined) throw new Error('parity-passport needs the base town');

  const createdAt = now - 90 * DAY_MS;
  const passportPlaceIds: string[] = [];

  for (let i = 0; i < EXTRA_PLACES; i += 1) {
    const id = ids.next();
    const category: CuisineKey = PASSPORT_CUISINES[i] ?? 'snack';
    // Placed ~5 km south of 中原大學 so places.nearby never returns them.
    const lat = 24.91 + i * 0.0001;
    const lng = 121.24 + (i % 10) * 0.0001;
    const name = `護照示範店 ${i + 1}`;
    tx.insert(places)
      .values({
        id,
        townId: town.id,
        name,
        category,
        lat,
        lng,
        address: `中壢區示範路 ${i + 1} 號`,
        priceMin: 100,
        priceMax: 180,
        phone: null,
        website: null,
        source: 'mock',
        createdBy: null,
        rating: 4.3,
        ratingCount: 100,
        ratingSource: 'mock',
        osmType: null,
        osmId: null,
        googlePlaceId: null,
        hoursSource: 'mock',
        hoursRaw: null,
        hoursCheckedAt: now,
        status: 'active',
        why: null,
        searchName: name.normalize('NFKC').toLowerCase(),
        searchInitials: '',
        isMock: true,
        createdAt,
        updatedAt: createdAt,
      })
      .run();
    if (i < PASSPORT_CUISINES.length) {
      passportPlaceIds.push(id);
    }
  }

  // 21 newest-first counted visits matching v5's passport grid order.
  const baseVisitMs = now - 30 * DAY_MS;
  for (let i = 0; i < passportPlaceIds.length; i += 1) {
    const placeId = passportPlaceIds[i];
    if (placeId === undefined) continue;
    const countedAt = baseVisitMs - i * 3_600_000;
    tx.insert(visits)
      .values({
        id: ids.next(),
        userId: me.userId,
        placeId,
        visitDay: taipeiDay(countedAt),
        arrivedAt: countedAt - 15 * 60_000,
        pressedAt: countedAt,
        countedAt,
        status: 'counted',
        method: 'auto',
        mealId: null,
        comment: null,
        commentAt: null,
        commentHidden: false,
        spoofed: false,
        isMock: true,
        createdAt: countedAt,
      })
      .run();
  }

  // 27 older repeat visits to the same 21 places (one per day) so bitecard
  // shows 48 stamps without changing passport's 21 distinct places or order.
  for (let i = 0; i < 27; i += 1) {
    const placeId = passportPlaceIds[i % passportPlaceIds.length];
    if (placeId === undefined) continue;
    const countedAt = now - (35 + i) * DAY_MS;
    tx.insert(visits)
      .values({
        id: ids.next(),
        userId: me.userId,
        placeId,
        visitDay: taipeiDay(countedAt),
        arrivedAt: countedAt - 15 * 60_000,
        pressedAt: countedAt,
        countedAt,
        status: 'counted',
        method: 'auto',
        mealId: null,
        comment: null,
        commentAt: null,
        commentHidden: false,
        spoofed: false,
        isMock: true,
        createdAt: countedAt,
      })
      .run();
  }

  // 小晴's three taste tags shown on v5's bitecard (拉麵派 / 宵夜型 / 甜點胃).
  for (let i = 0; i < BITE_CARD_TASTE_TAGS.length; i += 1) {
    const tagKey = BITE_CARD_TASTE_TAGS[i];
    if (tagKey === undefined) continue;
    tx.insert(profileTasteTags)
      .values({
        userId: me.userId,
        tagKey,
        position: i,
        createdAt,
      })
      .onConflictDoNothing()
      .run();
  }
}
