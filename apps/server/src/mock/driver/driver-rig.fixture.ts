/**
 * Shared fixture for the WP3.9 mock driver acceptance tests (`rules.md`
 * §20.3–20.5): one deterministically seeded mock world per file, a fresh
 * `buildApp` with a manual mock driver and fake clock per test, real-user
 * helpers, and a presence `record` capture that keeps every fix the driver
 * writes (the store itself only retains 15 minutes).
 *
 * Every time is the injected fake clock; nothing reads `Date.now()`.
 */
import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  type FakeClock,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect, vi } from 'vitest';

import { buildApp } from '../../app';
import { createTestDb, type DbHandle } from '../../db';
import {
  all,
  createUserWithProfile,
  insertRow,
  num,
  one,
  str,
  type DbRow,
  type SqlValue,
} from '../../db/test-fixtures';
import { PresenceStore, type PresenceFix } from '../../presence/store';
import { seedBase } from '../../seed/base';
import { seedMock, MOCK_SEED } from '../../seed/mock';
import { dmKey, pairKey } from '../../social/relations';

/** Tuesday 12:00 Taipei — the frozen noon every test starts from. */
export const NOW = Date.parse('2026-12-08T12:00:00+08:00');
/** 校門口, the seeded town's first spot. */
export const GATE = { lat: 24.957228, lng: 121.240428 };
export const HOST = '127.0.0.1:5181';
export const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};

const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x77703939));

/** A fresh UUIDv7 id for rows the fixture inserts directly. */
export function nextId(): string {
  return IDS.next();
}

/** A migrated in-memory DB seeded with the mock world at `now`. */
export function seedDriverDb(now = NOW): DbHandle {
  const h = createTestDb();
  seedBase(h);
  seedMock(h, { now, seed: MOCK_SEED });
  return h;
}

export interface DriverRig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
}

/** `buildApp` with a manual mock driver on the given clock. */
export function makeDriverApp(
  h: DbHandle,
  startMs: number,
  opts: { mockWorld?: boolean; mockDriver?: 'off' | 'manual' | 'auto' } = {},
): DriverRig {
  const clock = createFakeClock(startMs);
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    logger: false,
    mockWorld: opts.mockWorld,
    mockDriver: opts.mockDriver ?? 'manual',
  });
  return { app, h, clock };
}

/** The driver after its `start()` backfill, with the interval already stopped. */
export async function bootDriver(rig: DriverRig): Promise<void> {
  rig.app.mockDriver!.start();
  rig.app.mockDriver!.stop();
  await rig.app.mockDriver!.tick();
}

/** Ticks every `stepMs` from `fromMs + stepMs` through `toMs` inclusive. */
export async function tickFor(
  rig: DriverRig,
  fromMs: number,
  toMs: number,
  stepMs: number,
  onTick?: (at: number) => Promise<void> | void,
): Promise<void> {
  for (let at = fromMs + stepMs; at <= toMs; at += stepMs) {
    rig.clock.set(at);
    await rig.app.mockDriver!.tick();
    if (onTick !== undefined) await onTick(at);
  }
}

export interface RecordedFix {
  userId: string;
  lat: number;
  lng: number;
  /** The `receivedAt` the driver passed to `presence.record`. */
  receivedAt: number;
}

export interface CapturedFixes {
  readonly fixes: readonly RecordedFix[];
  restore(): void;
}

type RecordArgs = Parameters<PresenceStore['record']>;

/**
 * Captures every `PresenceStore.record` call (the §20.3 ingestion path) so a
 * test can inspect fixes older than the store's 15-minute retention.
 */
export function capturePresence(clock: FakeClock): CapturedFixes {
  const fixes: RecordedFix[] = [];
  // The spy replaces the prototype method, so keep the original to delegate to.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const impl = PresenceStore.prototype.record;
  const spy = vi.spyOn(PresenceStore.prototype, 'record').mockImplementation(function mockRecord(
    this: PresenceStore,
    userId: RecordArgs[0],
    fix: RecordArgs[1],
    now?: RecordArgs[2],
  ) {
    const receivedAt = now ?? clock.now();
    fixes.push({ userId, lat: fix.lat, lng: fix.lng, receivedAt });
    return impl.call(this, userId, fix, receivedAt);
  });
  return {
    fixes,
    restore() {
      spy.mockRestore();
    },
  };
}

let userSerial = 0;

export interface RealUserOptions {
  displayName?: string;
  handle?: string;
  visibility?: 'anon' | 'count' | 'hidden';
  mockVisible?: boolean;
  clockSpeed?: 1 | 16;
  onboardingDone?: boolean;
}

/** Inserts a real user and profile, onboarding done by default. */
export function addUser(h: DbHandle, opts: RealUserOptions = {}): string {
  const userId = nextId();
  createUserWithProfile(h.sqlite, { id: userId, is_mock: 0, created_at: NOW - 2 * DAY_MS });
  userSerial += 1;
  const handle = opts.handle ?? `real${String(userSerial).padStart(3, '0')}`;
  const townId = townRow(h).id;
  h.sqlite
    .prepare(
      `UPDATE profiles
          SET display_name = ?, handle = ?, visibility = ?, town_id = ?,
              mock_visible = ?, clock_speed = ?, onboarding_done_at = ?, updated_at = ?
        WHERE user_id = ?`,
    )
    .run(
      opts.displayName ?? '真實使用者',
      handle,
      opts.visibility ?? 'anon',
      townId,
      opts.mockVisible === false ? 0 : 1,
      opts.clockSpeed ?? 1,
      opts.onboardingDone === false ? null : NOW,
      NOW,
      userId,
    );
  return userId;
}

export interface PersonaInfo {
  userId: string;
  displayName: string;
  handle: string;
  kind: string;
}

/** Users in `mock_personas`, optionally filtered by kind. */
export function personas(h: DbHandle, kind?: 'friend' | 'stranger' | 'history'): PersonaInfo[] {
  const rows = all(
    h.sqlite,
    `SELECT u.id AS user_id, p.display_name AS display_name, p.handle AS handle,
            m.kind AS kind
       FROM mock_personas m
       JOIN users u ON u.id = m.user_id
       JOIN profiles p ON p.user_id = u.id
      ${kind === undefined ? '' : 'WHERE m.kind = ?'}
      ORDER BY p.handle`,
    ...(kind === undefined ? [] : [kind]),
  );
  return rows.map((row) => ({
    userId: str(row['user_id']),
    displayName: str(row['display_name']),
    handle: str(row['handle']),
    kind: str(row['kind']),
  }));
}

/** One seeded persona by its stable handle. */
export function personaByHandle(h: DbHandle, handle: string): PersonaInfo {
  const found = personas(h).find((persona) => persona.handle === handle);
  if (found === undefined) throw new Error(`no persona with handle ${handle}`);
  return found;
}

export interface TownRow {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
}

/** The seeded 中原大學 town row. */
export function townRow(h: DbHandle): TownRow {
  const row = one(h.sqlite, 'SELECT id, center_lat, center_lng, radius_m FROM towns LIMIT 1');
  return {
    id: str(row['id']),
    lat: num(row['center_lat']),
    lng: num(row['center_lng']),
    radiusM: num(row['radius_m']),
  };
}

export function signIn(rig: DriverRig, userId: string): Promise<string> {
  return rig.app
    .inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: MUTATION_HEADERS,
      payload: { userId },
    })
    .then((response) => {
      const raw = response.headers['set-cookie'];
      const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
      const session = cookies.find((cookie) => cookie.startsWith('bm_sid='));
      if (session === undefined) throw new Error('dev session set no cookie');
      return session.split(';')[0] ?? '';
    });
}

/** Signs up a real user, completes onboarding (starter pack) and returns both. */
export async function onboard(
  rig: DriverRig,
  opts: RealUserOptions = {},
): Promise<{ userId: string; cookie: string }> {
  const userId = addUser(rig.h, opts);
  const cookie = await signIn(rig, userId);
  const response = await mutateRaw(rig, cookie, 'me.completeOnboarding');
  expect(response.statusCode).toBe(200);
  return { userId, cookie };
}

export function queryRaw(
  rig: DriverRig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  const url =
    input === undefined
      ? `/api/trpc/${path}`
      : `/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`;
  return rig.app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });
}

export function mutateRaw(
  rig: DriverRig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...MUTATION_HEADERS, cookie },
    payload: input ?? {},
  });
}

export function query<T>(
  rig: DriverRig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<T> {
  return queryRaw(rig, cookie, path, input).then((response) => readData<T>(response));
}

export function mutate<T>(
  rig: DriverRig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<T> {
  return mutateRaw(rig, cookie, path, input).then((response) => readData<T>(response));
}

/** Asserts a 200 tRPC success and returns `result.data`. */
export function readData<T>(response: LightMyRequestResponse): T {
  expect(response.statusCode).toBe(200);
  return response.json<{ result: { data: T } }>().result.data;
}

/** The tRPC error code of a non-200 response. */
export function errorCode(response: LightMyRequestResponse): string | undefined {
  return response.json<{ error?: { data?: { code?: string } } }>().error?.data?.code;
}

function bboxAround(point: { lat: number; lng: number }, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

/** `presence.snapshot` around a point. */
export function snapshot(
  rig: DriverRig,
  cookie: string,
  point: { lat: number; lng: number } = GATE,
): Promise<PresenceSnapshotOutput> {
  return query<PresenceSnapshotOutput>(rig, cookie, 'presence.snapshot', {
    bbox: bboxAround(point),
  });
}

/** `presence.update` at the rig's current fake-clock instant. */
export function enterFix(
  rig: DriverRig,
  cookie: string,
  point: { lat: number; lng: number } = GATE,
): Promise<LightMyRequestResponse> {
  return mutateRaw(rig, cookie, 'presence.update', {
    ...point,
    accuracy: 12,
    at: rig.clock.now(),
  });
}

export function addFriend(h: DbHandle, a: string, b: string, since = NOW): void {
  const { low, high } = pairKey(a, b);
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: since,
  });
}

export interface IntentInput {
  foodKey?: string;
  untilAt: number;
  at?: number;
  seats?: number;
  audience?: 'nearby' | 'friends';
}

/** Inserts a user's single active intent (real users' rows in tests). */
export function addIntent(h: DbHandle, userId: string, input: IntentInput): string {
  const id = nextId();
  insertRow(h.sqlite, 'intents', {
    id,
    user_id: userId,
    food_key: input.foodKey ?? 'ramen',
    until_at: input.untilAt,
    seats: input.seats ?? 2,
    audience: input.audience ?? 'nearby',
    ended_at: null,
    created_at: input.at ?? NOW,
  });
  return id;
}

/** A DM with both members and no messages. */
export function addDm(h: DbHandle, a: string, b: string, at = NOW): string {
  const id = nextId();
  insertRow(h.sqlite, 'conversations', {
    id,
    kind: 'dm',
    meal_id: null,
    dm_key: dmKey(a, b),
    last_message_at: at,
    created_at: at,
  });
  for (const userId of [a, b]) {
    insertRow(h.sqlite, 'conversation_members', {
      conversation_id: id,
      member_key: `u:${userId}`,
      last_read_message_id: null,
      muted: 0,
      joined_at: at,
      left_at: null,
      created_at: at,
    });
  }
  return id;
}

export function addMessage(
  h: DbHandle,
  conversationId: string,
  senderId: string,
  body: string,
  at = NOW,
): string {
  const id = nextId();
  insertRow(h.sqlite, 'messages', {
    id,
    conversation_id: conversationId,
    sender_key: `u:${senderId}`,
    kind: 'text',
    body,
    client_id: nextId(),
    created_at: at,
  });
  return id;
}

/** The conversation id of the DM between two users, or null. */
export function dmConversation(h: DbHandle, a: string, b: string): string | null {
  const found = rows(h, 'SELECT id FROM conversations WHERE dm_key = ?', dmKey(a, b))[0];
  return found !== undefined && typeof found['id'] === 'string' ? found['id'] : null;
}

export function addMessageRequest(
  h: DbHandle,
  opts: { from: string; to: string; body?: string; status?: string; createdAt?: number },
): string {
  const id = nextId();
  insertRow(h.sqlite, 'message_requests', {
    id,
    from_user_id: opts.from,
    to_user_id: opts.to,
    intent_id: null,
    body: opts.body ?? '嗨',
    status: opts.status ?? 'pending',
    decided_at: null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

export function addFriendRequest(
  h: DbHandle,
  opts: { from: string; to: string; status?: string; createdAt?: number },
): string {
  const id = nextId();
  insertRow(h.sqlite, 'friend_requests', {
    id,
    from_user_id: opts.from,
    to_user_id: opts.to,
    status: opts.status ?? 'pending',
    decided_at: null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

export function rows(h: DbHandle, sql: string, ...params: SqlValue[]): DbRow[] {
  return all(h.sqlite, sql, ...params);
}

export function row(h: DbHandle, sql: string, ...params: SqlValue[]): DbRow {
  return one(h.sqlite, sql, ...params);
}

export function deleteJobs(h: DbHandle): void {
  h.sqlite.prepare('DELETE FROM jobs').run();
}

export function reactJobs(h: DbHandle): DbRow[] {
  return rows(h, `SELECT id, status, run_at, payload FROM jobs WHERE kind = 'mock.react'`);
}

/** The newest persona message body in a conversation, or null. */
export function newestPersonaMessage(
  h: DbHandle,
  conversationId: string,
  personaId: string,
): string | null {
  const result = rows(
    h,
    `SELECT body FROM messages
      WHERE conversation_id = ? AND sender_key = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    conversationId,
    `u:${personaId}`,
  )[0];
  return result !== undefined && typeof result['body'] === 'string' ? result['body'] : null;
}

export function countPersonaMessages(
  h: DbHandle,
  conversationId: string,
  personaId: string,
): number {
  return num(
    one(
      h.sqlite,
      `SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ? AND sender_key = ?`,
      conversationId,
      `u:${personaId}`,
    )['c'],
  );
}

export function activeStrangerIntentCount(h: DbHandle, now: number): number {
  return num(
    one(
      h.sqlite,
      `SELECT COUNT(*) AS c
         FROM intents i
         JOIN mock_personas m ON m.user_id = i.user_id
        WHERE m.kind = 'stranger' AND i.ended_at IS NULL AND i.until_at > ?`,
      now,
    )['c'],
  );
}

export type { PresenceFix };
