/**
 * Stranger-hosted open tables (`rules.md` §20.3, §20.5):
 * Creates 1–2 open tables per Taipei day + meal slot while now ∈ [07:00, 22:00),
 * deduped via persisted `table:<day>:<slot>:<i>` job rows.
 */
import {
  CUISINE_KEYS,
  MINUTE_MS,
  MOCK_MOVE_START_HOUR,
  MOCK_OPEN_TABLES_MAX,
  MOCK_OPEN_TABLES_MIN,
  SLOT_AFTERNOON_START_MIN,
  SLOT_DINNER_START_MIN,
  SLOT_LATE_NIGHT_START_MIN,
  SLOT_LUNCH_START_MIN,
  mulberry32,
  taipeiDay,
  taipeiDayStart,
  taipeiMinute,
  type Clock,
  type CuisineKey,
  type MockIntentSlot,
} from '@bitemap/shared';

import type { DbHandle } from '../../db';
import { jobs } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { mealRefOf } from '../../meals/refs';
import { slotForMinute } from '../../places/browse';
import type { deriveAppKeys } from '../../secrets';
import type { appRouter } from '../../trpc/root';
import { hashString, mixSeed } from './movement';

const OPEN_TABLE_START_MIN = MOCK_MOVE_START_HOUR * 60;
const OPEN_TABLE_END_MIN = 22 * 60;
const OPEN_TABLE_LATEST_MEET_MIN = 22 * 60 + 45;
const GRID_MIN = 15;
const GRID_MS = GRID_MIN * MINUTE_MS;

type RouterCaller = ReturnType<typeof appRouter.createCaller>;
type DbRow = Record<string, unknown>;

function slotEndMin(slot: MockIntentSlot): number {
  switch (slot) {
    case 'breakfast':
      return SLOT_LUNCH_START_MIN;
    case 'lunch':
      return SLOT_AFTERNOON_START_MIN;
    case 'afternoon':
      return SLOT_DINNER_START_MIN;
    case 'dinner':
      return SLOT_LATE_NIGHT_START_MIN;
    case 'late':
      return OPEN_TABLE_LATEST_MEET_MIN + GRID_MIN;
  }
}

export interface OpenTableDeps {
  h: DbHandle;
  clock: Clock;
  keys: ReturnType<typeof deriveAppKeys>;
  seed: number;
  strangerIds: readonly string[];
  callerFor: (personaId: string) => RouterCaller;
}

function hasTableKey(h: DbHandle, key: string): boolean {
  const found = h.sqlite
    .prepare(
      `SELECT 1 AS one FROM jobs
        WHERE kind = 'mock.table' AND dedupe_key = ?
        LIMIT 1`,
    )
    .get(key);
  return found !== undefined;
}

export async function topUpOpenTables(deps: OpenTableDeps): Promise<void> {
  const { h, clock, keys, seed, strangerIds, callerFor } = deps;
  const now = clock.now();
  const minute = taipeiMinute(now);
  if (minute < OPEN_TABLE_START_MIN || minute >= OPEN_TABLE_END_MIN) return;
  if (strangerIds.length === 0) return;

  const day = taipeiDay(now);
  const slot = slotForMinute(minute).slot;
  const slotRng = mulberry32(mixSeed(seed, hashString(`${day}:${slot}`), 0x6f70656e));
  const target =
    MOCK_OPEN_TABLES_MIN +
    Math.floor(slotRng() * (MOCK_OPEN_TABLES_MAX - MOCK_OPEN_TABLES_MIN + 1));

  const minAt = Math.ceil((now + 30 * MINUTE_MS) / GRID_MS) * GRID_MS;
  const maxMin = Math.min(slotEndMin(slot) - GRID_MIN, OPEN_TABLE_LATEST_MEET_MIN);
  const maxAt = taipeiDayStart(now) + maxMin * MINUTE_MS;
  if (minAt > maxAt) return;

  const spotRows = h.sqlite.prepare('SELECT id FROM town_spots ORDER BY id').all() as DbRow[];
  const spotIds = spotRows
    .map((r) => (typeof r['id'] === 'string' ? r['id'] : ''))
    .filter((id) => id !== '');
  if (spotIds.length === 0) return;

  const placeRows = h.sqlite.prepare('SELECT id, category FROM places ORDER BY id').all() as DbRow[];
  const places = placeRows
    .map((r) => ({
      id: typeof r['id'] === 'string' ? r['id'] : '',
      category: typeof r['category'] === 'string' ? r['category'] : '',
    }))
    .filter(
      (p) => p.id !== '' && (CUISINE_KEYS as readonly string[]).includes(p.category),
    );
  const usedPlaceIds = new Set<string>();
  const usedCategories = new Set<string>();

  const activeHosts = new Set(
    (
      h.sqlite
        .prepare(
          `SELECT host_user_id FROM meals
            WHERE open_to_nearby = 1 AND state IN ('choosing', 'decided')`,
        )
        .all() as DbRow[]
    ).map((r) => (typeof r['host_user_id'] === 'string' ? r['host_user_id'] : '')),
  );

  const steps = Math.floor((maxAt - minAt) / GRID_MS) + 1;
  const stepsPerTable = Math.max(1, Math.floor(steps / target));

  for (let i = 0; i < target; i += 1) {
    const key = `table:${day}:${slot}:${i}`;
    if (hasTableKey(h, key)) continue;

    const rng = mulberry32(mixSeed(seed, hashString(key), 0x7461626c));
    const eligibleHosts = strangerIds.filter((id) => !activeHosts.has(id));
    if (eligibleHosts.length === 0) break;

    const hostId = eligibleHosts[Math.floor(rng() * eligibleHosts.length)]!;
    const spotId = spotIds[Math.floor(rng() * spotIds.length)]!;

    // Pick a distinct real place, preferring a category not yet used in this
    // loop so consecutive demo tables show different cuisines.
    let pickedPlace: { id: string; category: string } | null = null;
    if (places.length > 0) {
      const unused = places.filter((p) => !usedPlaceIds.has(p.id));
      const freshCategory = unused.filter((p) => !usedCategories.has(p.category));
      const pool = freshCategory.length > 0 ? freshCategory : unused.length > 0 ? unused : places;
      pickedPlace = pool[Math.floor(rng() * pool.length)]!;
      usedPlaceIds.add(pickedPlace.id);
      usedCategories.add(pickedPlace.category);
    }
    const foodKeyCategory =
      pickedPlace !== null && (CUISINE_KEYS as readonly string[]).includes(pickedPlace.category)
        ? (pickedPlace.category as CuisineKey)
        : null;
    const useFixedPlace = pickedPlace !== null && i % 3 !== 2;

    // Spread meet times across the slot: partition the available steps
    // across the target tables so they do not land on the same meetAt.
    const meetStep =
      steps >= target
        ? i * stepsPerTable + Math.floor(rng() * stepsPerTable)
        : Math.floor(rng() * steps);
    const meetAt = minAt + meetStep * GRID_MS;
    const capacity = 4 + Math.floor(rng() * 3); // 4..6
    const approvalRequired = rng() < 0.5;
    const extraGuests = Math.floor(rng() * 3); // 0..2 → total 1..3

    try {
      const created = await callerFor(hostId).meals.create({
        meetAt,
        meet: { spotId },
        mode: useFixedPlace ? 'fixed' : 'swipe',
        ...(useFixedPlace && pickedPlace !== null ? { placeId: pickedPlace.id } : {}),
        foodKeys: foodKeyCategory !== null ? [foodKeyCategory] : [],
        inviteUserIds: [],
        openToNearby: true,
        approvalRequired,
        womenOnly: false,
        sameSchoolOnly: false,
        capacity,
      });
      activeHosts.add(hostId);

      // Persist dedupe marker under kind 'mock.table' so restarts never recreate
      // this table and 'mock.react' stays strictly one row per persona reaction.
      h.db
        .insert(jobs)
        .values({
          id: createRuntimeIds(clock).next(),
          kind: 'mock.table',
          runAt: now,
          payload: { kind: 'openTable', key },
          dedupeKey: key,
          status: 'done',
          attempts: 0,
          lastError: null,
          createdAt: now,
        })
        .run();

      // Join 0..2 additional stranger members through the real procedures.
      const guestPool = strangerIds.filter((id) => id !== hostId);
      const picked = new Set<string>();
      for (let g = 0; g < extraGuests && picked.size < guestPool.length; g += 1) {
        const guestId = guestPool[Math.floor(rng() * guestPool.length)]!;
        if (picked.has(guestId)) continue;
        picked.add(guestId);
        try {
          const guestCaller = callerFor(guestId);
          await guestCaller.meals.ackTableRules({});
          await guestCaller.meals.requestJoin({ id: created.id });
          if (approvalRequired) {
            const ref = mealRefOf(keys.mealRef, created.id, `u:${guestId}`);
            await callerFor(hostId).meals.approveJoin({
              id: created.id,
              ref,
              approve: true,
            });
          }
        } catch {
          // Skip if guest couldn't join for any reason.
        }
      }
    } catch {
      // Skip if host couldn't create the table this tick.
    }
  }
}
