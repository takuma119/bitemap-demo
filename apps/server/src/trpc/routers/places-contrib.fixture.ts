/**
 * Shared fixtures for the WP2.2 contribution acceptance tests. Every test gets
 * its own in-memory DB; seed rows are written directly (places, reports,
 * friendships, users.role/created_at), everything else is read back through
 * the procedures.
 */
import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  destination,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type HoursInterval,
} from '@bitemap/shared';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { TOWN } from '../../../seed/town';
import type { Context } from '../context';
import { appRouter } from '../root';

/** Monday 12:00 Taipei; the tests' frozen weekday noon. */
export const MON_NOW = taipeiTimeAt('2026-12-07', 12 * 60);

export const TOWN_CENTER = TOWN.center;

export const handles: DbHandle[] = [];

let fixtureSerial = 0;
const fixtureIds = createIdFactory(fixedClock(MON_NOW), mulberry32(0x636f6e74));

export function newDb(opts: { mock?: boolean; now?: number } = {}): DbHandle {
  const h = createTestDb();
  seedBase(h);
  if (opts.mock === true) seedMock(h, { now: opts.now ?? MON_NOW, seed: MOCK_SEED });
  handles.push(h);
  return h;
}

export function closeHandles(): void {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
}

export function callerFor(h: DbHandle, userId: string | null, now: number = MON_NOW) {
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

/** The seeded CYCU town id. */
export function townIdFor(h: DbHandle): string {
  const row = h.sqlite.prepare('SELECT id FROM towns WHERE slug = ?').get(TOWN.slug) as
    { id: string } | undefined;
  if (row === undefined) throw new Error('seeded cycu town missing');
  return row.id;
}

/** Inserts a user and profile; `createdAt` drives the new-account limit. */
export function addUser(
  h: DbHandle,
  opts: { createdAt?: number; role?: 'user' | 'admin'; displayName?: string } = {},
): string {
  const userId = createUserWithProfile(h.sqlite, {
    created_at: opts.createdAt ?? MON_NOW - 2 * DAY_MS,
    ...(opts.role === undefined ? {} : { role: opts.role }),
  });
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?')
    .run(opts.displayName ?? '測試使用者', userId);
  return userId;
}

export function addFriend(h: DbHandle, a: string, b: string): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: MON_NOW,
  });
}

export interface PlaceSeed {
  name?: string;
  category?: string;
  lat: number;
  lng: number;
  priceMin?: number | null;
  priceMax?: number | null;
  hours?: HoursInterval[] | null;
  status?: 'active' | 'closed' | 'hidden' | 'deleted';
  source?: 'mock' | 'user' | 'admin';
  createdBy?: string | null;
  hoursCheckedAt?: number | null;
  why?: string | null;
}

/** Inserts one place and (optionally) its weekly hours. */
export function insertPlace(h: DbHandle, opts: PlaceSeed): string {
  fixtureSerial += 1;
  const id = fixtureIds.next();
  const name = opts.name ?? `既有店 ${fixtureSerial}`;
  insertRow(h.sqlite, 'places', {
    id,
    town_id: townIdFor(h),
    name,
    category: opts.category ?? 'ramen',
    lat: opts.lat,
    lng: opts.lng,
    address: null,
    price_min: opts.priceMin === undefined ? 80 : opts.priceMin,
    price_max: opts.priceMax === undefined ? 150 : opts.priceMax,
    phone: null,
    website: null,
    source: opts.source ?? 'mock',
    created_by: opts.createdBy ?? null,
    rating: 4,
    rating_count: 100,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'mock',
    hours_raw: null,
    hours_checked_at: opts.hoursCheckedAt === undefined ? MON_NOW : opts.hoursCheckedAt,
    status: opts.status ?? 'active',
    why: opts.why ?? null,
    search_name: name,
    search_initials: '',
    is_mock: (opts.source ?? 'mock') === 'mock' ? 1 : 0,
    updated_at: MON_NOW,
    created_at: MON_NOW,
  });
  if (opts.hours !== undefined && opts.hours !== null) {
    for (const interval of opts.hours) {
      insertRow(h.sqlite, 'place_hours', {
        place_id: id,
        weekday: interval.weekday,
        open_min: interval.openMin,
        close_min: interval.closeMin,
        created_at: MON_NOW,
      });
    }
  }
  return id;
}

/** Inserts `reporterIds.length` open user reports against `targetUserId`. */
export function addUserReports(
  h: DbHandle,
  opts: { targetUserId: string; reporterIds: readonly string[]; createdAt?: number },
): void {
  for (const reporterId of opts.reporterIds) {
    insertRow(h.sqlite, 'reports', {
      id: fixtureIds.next(),
      reporter_id: reporterId,
      target_kind: 'user',
      target_id: opts.targetUserId,
      target_user_id: opts.targetUserId,
      reason: 'harass',
      note: null,
      status: 'open',
      resolved_at: null,
      resolver_id: null,
      created_at: opts.createdAt ?? MON_NOW,
    });
  }
}

/** A well-formed id that is not in any table. */
export function nextId(): string {
  return fixtureIds.next();
}

export function placeCount(h: DbHandle): number {
  const row = h.sqlite.prepare('SELECT COUNT(*) AS n FROM places').get() as { n: number };
  return row.n;
}

/** A distinct, well-separated point inside the town for limit tests. */
export function limitPoint(index: number) {
  return destination(TOWN_CENTER, index * 33, 600);
}

/** Two weekday lunch intervals, used as the base hours of a created place. */
export const BASE_HOURS: HoursInterval[] = [
  { weekday: 0, openMin: 660, closeMin: 840 },
  { weekday: 1, openMin: 660, closeMin: 840 },
];
