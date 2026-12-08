import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  type FakeClock,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import sharp from 'sharp';
import { expect } from 'vitest';

import { buildApp } from '../../app';
import { GUEST_COOKIE, newGuestToken } from '../../auth/guest';
import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow } from '../../db/test-fixtures';
import { MemoryMediaStore } from '../../photos/media-store';
import { searchInitials, searchName } from '../../places/search-index';
import { seedBase } from '../../seed/base';
import { TOWN } from '../../../seed/town';

/** Monday 12:00 Taipei, frozen weekday noon. */
export const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
export const HOST = '127.0.0.1:5181';
export const ORIGIN = 'http://127.0.0.1:5181';
export const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};

export const TOWN_CENTER = TOWN.center;

const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x61646d69));

export function nextId(): string {
  return IDS.next();
}

export interface AdminRig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  media: MemoryMediaStore;
}

const rigs: AdminRig[] = [];

export async function closeAdminRigs(): Promise<void> {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
}

export function makeAdminRig(opts: { mockWorld?: boolean; otpFixedCode?: string } = {}): AdminRig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const media = new MemoryMediaStore();
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    media,
    mockWorld: opts.mockWorld ?? true,
    otpFixedCode: opts.otpFixedCode ?? '123456',
    logger: false,
  });
  const rig: AdminRig = { app, h, clock, media };
  rigs.push(rig);
  return rig;
}

export function townIdFor(h: DbHandle): string {
  const row = h.sqlite.prepare('SELECT id FROM towns WHERE slug = ?').get(TOWN.slug) as
    { id: string } | undefined;
  if (row === undefined) throw new Error('seeded cycu town missing');
  return row.id;
}

let userSerial = 0;

export interface AddUserOpts {
  displayName?: string;
  handle?: string;
  phone?: string;
  admin?: boolean;
  status?: 'active' | 'banned' | 'deleted';
  isMock?: boolean;
  createdAt?: number;
}

export function addUser(h: DbHandle, opts: AddUserOpts = {}): string {
  const userId = nextId();
  userSerial += 1;
  const handle = opts.handle ?? `admuser${String(userSerial).padStart(3, '0')}`;
  createUserWithProfile(h.sqlite, {
    id: userId,
    ...(opts.phone === undefined ? {} : { phone_e164: opts.phone }),
    is_mock: opts.isMock === true ? 1 : 0,
    created_at: opts.createdAt ?? NOW - 2 * DAY_MS,
  });
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ?, handle = ? WHERE user_id = ?')
    .run(opts.displayName ?? `測試用戶${userSerial}`, handle, userId);
  if (opts.admin === true) {
    h.sqlite.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);
  }
  if (opts.status !== undefined) {
    h.sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run(opts.status, userId);
  }
  return userId;
}

export function addFriend(h: DbHandle, a: string, b: string): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: NOW,
  });
}

let placeSerial = 0;

export interface AddPlaceOpts {
  name?: string;
  category?: string;
  lat?: number;
  lng?: number;
  status?: 'active' | 'closed' | 'hidden' | 'deleted';
  source?: 'mock' | 'user' | 'admin';
  createdBy?: string | null;
  isMock?: boolean;
}

export function addPlace(h: DbHandle, opts: AddPlaceOpts = {}): string {
  placeSerial += 1;
  const id = nextId();
  const name = opts.name ?? `測試店家 ${placeSerial}`;
  insertRow(h.sqlite, 'places', {
    id,
    town_id: townIdFor(h),
    name,
    category: opts.category ?? 'ramen',
    lat: opts.lat ?? TOWN_CENTER.lat,
    lng: opts.lng ?? TOWN_CENTER.lng,
    address: '中壢區中北路 1 號',
    price_min: 100,
    price_max: 200,
    phone: null,
    website: null,
    source: opts.source ?? 'user',
    created_by: opts.createdBy ?? null,
    rating: null,
    rating_count: null,
    rating_source: null,
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'none',
    hours_raw: null,
    hours_checked_at: null,
    status: opts.status ?? 'active',
    why: null,
    search_name: searchName(name),
    search_initials: searchInitials(name),
    is_mock: opts.isMock === true ? 1 : 0,
    updated_at: NOW,
    created_at: NOW,
  });
  return id;
}

export function addCountedVisit(
  h: DbHandle,
  opts: {
    userId: string;
    placeId: string;
    at?: number;
    comment?: string | null;
    commentHidden?: boolean;
  },
): string {
  const at = opts.at ?? NOW - 60_000;
  const id = nextId();
  insertRow(h.sqlite, 'visits', {
    id,
    user_id: opts.userId,
    place_id: opts.placeId,
    visit_day: taipeiDay(at),
    arrived_at: at - 10 * 60_000,
    pressed_at: at,
    counted_at: at,
    status: 'counted',
    method: 'manual',
    meal_id: null,
    comment: opts.comment ?? null,
    comment_at: opts.comment !== undefined && opts.comment !== null ? at : null,
    comment_hidden: opts.commentHidden === true ? 1 : 0,
    spoofed: 0,
    is_mock: 0,
    created_at: at,
  });
  return id;
}

let cachedWebp: Buffer | null = null;

async function sampleWebp(): Promise<Buffer> {
  if (cachedWebp === null) {
    cachedWebp = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 201, g: 69, b: 45 } },
    })
      .webp()
      .toBuffer();
  }
  return cachedWebp;
}

export async function addWebpPhoto(
  rig: AdminRig,
  opts: {
    placeId: string;
    userId: string | null;
    status?: 'visible' | 'hidden' | 'deleted';
    createdAt?: number;
  },
): Promise<string> {
  const id = nextId();
  const path = `${id}.webp`;
  const buf = await sampleWebp();
  await rig.media.put(path, buf);
  const createdAt = opts.createdAt ?? rig.clock.now();
  insertRow(rig.h.sqlite, 'place_photos', {
    id,
    place_id: opts.placeId,
    user_id: opts.userId,
    source: 'user',
    path,
    width: 16,
    height: 16,
    bytes: buf.length,
    status: opts.status ?? 'visible',
    created_at: createdAt,
  });
  return id;
}

export function addMealAtPlace(
  h: DbHandle,
  opts: { hostUserId: string; placeId: string; at?: number },
): string {
  const at = opts.at ?? NOW;
  const id = nextId();
  insertRow(h.sqlite, 'meals', {
    id,
    host_user_id: opts.hostUserId,
    title: '約飯測試',
    meet_at: at + 30 * 60_000,
    meet_lat: TOWN_CENTER.lat,
    meet_lng: TOWN_CENTER.lng,
    meet_label: '校門口',
    meet_spot_id: null,
    mode: 'fixed',
    place_id: opts.placeId,
    state: 'decided',
    budget_max: null,
    open_to_nearby: 0,
    approval_required: 0,
    women_only: 0,
    same_school_only: 0,
    capacity: 4,
    deck_round: 1,
    decided_at: at,
    decision_kind: 'fixed',
    roulette_seed: null,
    spin_start_at: null,
    done_at: null,
    is_mock: 0,
    updated_at: at,
    version: 1,
    created_at: at,
  });
  return id;
}

export function addGuestCookie(rig: AdminRig, hostUserId: string, placeId: string): string {
  const mealId = addMealAtPlace(rig.h, { hostUserId, placeId, at: rig.clock.now() });
  const { token, tokenHash } = newGuestToken();
  insertRow(rig.h.sqlite, 'meal_guests', {
    id: nextId(),
    meal_id: mealId,
    nickname: '訪客測試',
    species: 'pig',
    colour: 'orig',
    token_hash: tokenHash,
    created_at: rig.clock.now(),
  });
  return `${GUEST_COOKIE}=${token}`;
}

export async function signIn(rig: AdminRig, userId: string): Promise<string> {
  const response = await rig.app.inject({
    method: 'POST',
    url: '/api/dev/session',
    headers: MUTATION_HEADERS,
    payload: { userId },
  });
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const session = cookies.find((cookie) => cookie.startsWith('bm_sid='));
  if (session === undefined) throw new Error('dev session set no cookie');
  return session.split(';')[0] ?? '';
}

function queryUrl(path: string, input?: unknown): string {
  if (input === undefined) return `/api/trpc/${path}`;
  return `/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`;
}

export function queryRaw(
  rig: AdminRig,
  cookie: string | null,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { host: HOST };
  if (cookie !== null) headers.cookie = cookie;
  return rig.app.inject({
    method: 'GET',
    url: queryUrl(path, input),
    headers,
  });
}

export function mutateRaw(
  rig: AdminRig,
  cookie: string | null,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { ...MUTATION_HEADERS };
  if (cookie !== null) headers.cookie = cookie;
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers,
    payload: input ?? {},
  });
}

export function readData<T>(response: LightMyRequestResponse): T {
  expect(response.statusCode).toBe(200);
  return response.json<{ result: { data: T } }>().result.data;
}

export function trpcError(response: LightMyRequestResponse): {
  code: string | undefined;
  message: string | undefined;
  httpStatus: number | undefined;
} {
  const body = response.json<{
    error?: { message?: string; data?: { code?: string; httpStatus?: number } };
  }>();
  return {
    code: body.error?.data?.code,
    message: body.error?.message,
    httpStatus: body.error?.data?.httpStatus,
  };
}

export function expectTrpcError(
  response: LightMyRequestResponse,
  code: string,
  message?: string,
): void {
  const err = trpcError(response);
  expect(err.code).toBe(code);
  if (message !== undefined) expect(err.message).toBe(message);
}
