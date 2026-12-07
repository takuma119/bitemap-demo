/**
 * Shared fixture for the WP4.2 meal/guest tests: a full `buildApp` on an
 * in-memory DB, a manual job runner, raw HTTP helpers and small place/profile
 * seed helpers. Nothing here assumes meal behaviour; tests read the response
 * shapes through the shared schemas.
 */
import {
  createFakeClock,
  createIdFactory,
  destination,
  fixedClock,
  mulberry32,
  type CuisineKey,
  type FakeClock,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { insertRow } from '../db/test-fixtures';
import { seedBase } from '../seed/base';
import {
  NOW,
  addFriend,
  addUser,
  eventsOfType,
  mutateRaw,
  nextId,
  queryRaw,
  readData,
  signIn,
  spyPublishes,
  trpcError,
  GATE,
} from '../social/social-rig.fixture';

export { NOW, GATE, addUser, addFriend, signIn, spyPublishes, eventsOfType, nextId };

/** Re-export the social rig's raw helpers under the names tests expect. */
export { readData, trpcError };

/** Alias of `readData` for meal tests. */
export const data = readData;

/** Alias of `trpcError` for meal tests. */
export const errorOf = trpcError;

export interface MealRig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  logs: string[];
}

const rigs: MealRig[] = [];

/** Closes every rig this module opened (also their DBs); works in afterEach. */
export async function closeMealRigs(): Promise<void> {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
}

function buildRig(h: DbHandle, clock: FakeClock, logs: string[]): MealRig {
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    mockDriver: 'off',
    jobs: 'manual',
    logger: {
      level: 'info',
      stream: {
        write(chunk: string) {
          logs.push(chunk);
        },
      },
    },
  });
  return { app, h, clock, logs };
}

/** A fresh in-memory meal rig at Monday 12:00 Taipei. */
export function makeMealRig(): MealRig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const rig = buildRig(h, clock, []);
  rigs.push(rig);
  return rig;
}

/** Closes the app but keeps its DB and clock, then builds a new app over them. */
export async function rebootMealRig(rig: MealRig): Promise<MealRig> {
  const index = rigs.indexOf(rig);
  if (index >= 0) rigs.splice(index, 1);
  await rig.app.close();
  const next = buildRig(rig.h, rig.clock, rig.logs);
  rigs.push(next);
  return next;
}

const QUERY_PATHS = new Set([
  'health.ping',
  'meals.get',
  'meals.listMine',
  'meals.invitesForMe',
  'meals.joinable',
  'meals.table',
  'meals.deck',
  'guest.preview',
]);

/** Calls a procedure: GET for queries, POST for mutations. */
export function call(
  rig: MealRig,
  cookie: string | null,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  if (QUERY_PATHS.has(path)) return queryRaw(rig, cookie ?? '', path, input);
  return mutateRaw(rig, cookie ?? '', path, input);
}

/** Reads one cookie pair (`name=value`) from a response's Set-Cookie header. */
export function cookieFrom(response: LightMyRequestResponse, name: string): string {
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const found = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (found === undefined) throw new Error(`response set no ${name} cookie`);
  return found.split(';')[0] ?? '';
}

/** Joins cookie pairs into one `Cookie` header value. */
export function withCookies(...cookies: Array<string | null | undefined>): string {
  return cookies
    .filter((cookie): cookie is string => cookie !== undefined && cookie !== null && cookie !== '')
    .join('; ');
}

let placeSerial = 0;
const PLACE_IDS = createIdFactory(fixedClock(NOW), mulberry32(0x6d65616c));

export interface NearPlaceOptions {
  dxM: number;
  dyM: number;
  category: CuisineKey;
  priceMin?: number | null;
  priceMax?: number | null;
  /** `always` = open 24/7, `closed` = known hours but shut at noon, `unknown` = no hours. */
  hours?: 'always' | 'closed' | 'unknown';
  rating?: number | null;
  status?: 'active' | 'closed' | 'hidden' | 'deleted';
}

function townIdOf(h: DbHandle): string | null {
  const row = h.sqlite.prepare('SELECT id FROM towns ORDER BY rowid LIMIT 1').get() as
    { id: string } | undefined;
  return row?.id ?? null;
}

/** Inserts one place `dxM`/`dyM` metres from `center`; returns its id. */
export function addPlaceNear(
  h: DbHandle,
  center: { lat: number; lng: number },
  opts: NearPlaceOptions,
): string {
  placeSerial += 1;
  const id = PLACE_IDS.next();
  const distance = Math.hypot(opts.dxM, opts.dyM);
  const bearing = (Math.atan2(opts.dxM, opts.dyM) * 180) / Math.PI;
  const point = distance === 0 ? center : destination(center, bearing, distance);
  const name = `示範店 ${placeSerial}`;
  const hours = opts.hours ?? 'always';
  const rating = opts.rating === undefined ? 4.2 : opts.rating;

  insertRow(h.sqlite, 'places', {
    id,
    town_id: townIdOf(h),
    name,
    category: opts.category,
    lat: point.lat,
    lng: point.lng,
    address: null,
    price_min: opts.priceMin === undefined ? 100 : opts.priceMin,
    price_max: opts.priceMax === undefined ? 180 : opts.priceMax,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating,
    rating_count: rating === null ? null : 10,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: hours === 'unknown' ? 'none' : 'mock',
    hours_raw: null,
    hours_checked_at: NOW,
    status: opts.status ?? 'active',
    why: null,
    search_name: name,
    search_initials: '',
    is_mock: 1,
    updated_at: NOW,
    created_at: NOW,
  });

  if (hours !== 'unknown') {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      insertRow(h.sqlite, 'place_hours', {
        place_id: id,
        weekday,
        open_min: 0,
        close_min: hours === 'always' ? 1440 : 60,
        created_at: NOW,
      });
    }
  }
  return id;
}

/**
 * Adds `n` active, always-open places at distinct distances (80 m + 60 m per
 * step) cycling through six cuisines. Returns their ids.
 */
export function seedDeckPlaces(
  h: DbHandle,
  center: { lat: number; lng: number },
  n: number,
): string[] {
  const cuisines: readonly CuisineKey[] = [
    'ramen',
    'curry',
    'noodles',
    'bento',
    'dessert',
    'coffee',
  ];
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    ids.push(
      addPlaceNear(h, center, {
        dxM: 0,
        dyM: 80 + 60 * i,
        category: cuisines[i % cuisines.length] ?? 'ramen',
        hours: 'always',
      }),
    );
  }
  return ids;
}

export function setGender(h: DbHandle, userId: string, gender: 'female' | 'male' | 'other'): void {
  h.sqlite.prepare('UPDATE profiles SET gender = ? WHERE user_id = ?').run(gender, userId);
}

export function setSchoolVerified(h: DbHandle, userId: string, schoolId: string | null): void {
  h.sqlite
    .prepare('UPDATE profiles SET school_id = ?, school_verified_at = ? WHERE user_id = ?')
    .run(schoolId, schoolId === null ? null : NOW, userId);
}

export function setTableAck(h: DbHandle, userId: string, at: number | null): void {
  h.sqlite.prepare('UPDATE profiles SET table_rules_ack_at = ? WHERE user_id = ?').run(at, userId);
}

/**
 * Sends `presence.update` at the rig's current instant. `presence.update`
 * accepts one fix per 5 s, so callers must advance the clock by at least
 * `PRESENCE_UPDATE_MIN_INTERVAL_MS` between fixes.
 */
export function fixFor(
  rig: MealRig,
  cookie: string,
  point: { lat: number; lng: number },
): Promise<LightMyRequestResponse> {
  return mutateRaw(rig, cookie, 'presence.update', {
    ...point,
    accuracy: 12,
    at: rig.clock.now(),
  });
}

export function addBlock(h: DbHandle, blockerId: string, blockedId: string): void {
  insertRow(h.sqlite, 'blocks', {
    blocker_id: blockerId,
    blocked_id: blockedId,
    created_at: NOW,
  });
}
