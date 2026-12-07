/**
 * Shared fixture for the §5/§6 acceptance tests: a full `buildApp` on an
 * in-memory DB and fake clock, HTTP helpers for `app.inject`, and seeded rows
 * for ghosts, intents, requests, blocks and reports. Fixes enter only through
 * `presence.update` (never by writing the presence store), and every time is
 * the injected fake clock.
 */
import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  type FakeClock,
  type FoodKey,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect, vi } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow } from '../db/test-fixtures';
import { dailyAlias, ghostIdFor } from '../privacy/alias';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { seedBase } from '../seed/base';
import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { dmKey } from './relations';

/** Monday 12:00 Taipei, the tests' frozen weekday noon. */
export const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
export const HOST = '127.0.0.1:5181';
export const ORIGIN = 'http://127.0.0.1:5181';
export const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};
export const KEYS = deriveAppKeys(DEV_APP_SECRET);

/** 校門口, the seeded town's first spot. */
export const GATE = { lat: 24.957228, lng: 121.240428 };

const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x3c0c1a1));

/** A fresh UUIDv7 id for rows this fixture inserts directly. */
export function nextId(): string {
  return IDS.next();
}

export interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  logs: string[];
}

const rigs: Rig[] = [];
let restoreSpy: (() => void) | null = null;

/** Closes every rig this module opened and restores any event spy. */
export async function closeRigs(): Promise<void> {
  restoreSpy?.();
  restoreSpy = null;
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
}

export function makeRig(level: 'info' | 'trace' = 'info'): Rig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const logs: string[] = [];
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    logger: {
      level,
      stream: {
        write(chunk: string) {
          logs.push(chunk);
        },
      },
    },
  });
  const rig: Rig = { app, h, clock, logs };
  rigs.push(rig);
  return rig;
}

let userSerial = 0;

export interface UserOptions {
  displayName?: string;
  handle?: string;
  visibility?: 'anon' | 'count' | 'hidden';
  species?: string;
  colour?: string;
  hat?: string | null;
  acc?: string | null;
  isMock?: boolean;
  mockVisible?: boolean;
  createdAt?: number;
}

/** Inserts a user plus profile and returns the user id. */
export function addUser(h: DbHandle, opts: UserOptions = {}): string {
  const userId = nextId();
  userSerial += 1;
  const handle = opts.handle ?? `user${String(userSerial).padStart(2, '0')}`;
  createUserWithProfile(h.sqlite, {
    id: userId,
    is_mock: opts.isMock === true ? 1 : 0,
    created_at: opts.createdAt ?? NOW - 2 * DAY_MS,
  });
  h.sqlite
    .prepare(
      `UPDATE profiles
          SET display_name = ?, handle = ?, visibility = ?, species = ?, colour = ?,
              hat = ?, acc = ?, mock_visible = ?
        WHERE user_id = ?`,
    )
    .run(
      opts.displayName ?? '測試使用者',
      handle,
      opts.visibility ?? 'anon',
      opts.species ?? 'pig',
      opts.colour ?? 'orig',
      opts.hat ?? null,
      opts.acc ?? null,
      opts.mockVisible === false ? 0 : 1,
      userId,
    );
  return userId;
}

/** The stored handle of a user (`friends.search` matches it exactly). */
export function handleOf(h: DbHandle, userId: string): string {
  const row = h.sqlite.prepare('SELECT handle FROM profiles WHERE user_id = ?').get(userId) as
    { handle: string } | undefined;
  if (row === undefined) throw new Error(`no profile for ${userId}`);
  return row.handle;
}

export function setVisibility(h: DbHandle, userId: string, visibility: string): void {
  h.sqlite.prepare('UPDATE profiles SET visibility = ? WHERE user_id = ?').run(visibility, userId);
}

export async function signIn(rig: Rig, userId: string): Promise<string> {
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
  rig: Rig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'GET',
    url: queryUrl(path, input),
    headers: { host: HOST, cookie },
  });
}

export function mutateRaw(
  rig: Rig,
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

/** Asserts a 200 tRPC success and returns `result.data`. */
export function readData<T>(response: LightMyRequestResponse): T {
  expect(response.statusCode).toBe(200);
  return response.json<{ result: { data: T } }>().result.data;
}

export interface TrpcErrorInfo {
  code: string | undefined;
  message: string | undefined;
  httpStatus: number | undefined;
}

/** Reads a tRPC error's shape from a non-200 `app.inject` response. */
export function trpcError(response: LightMyRequestResponse): TrpcErrorInfo {
  const body = response.json<{
    error?: { message?: string; data?: { code?: string; httpStatus?: number } };
  }>();
  return {
    code: body.error?.data?.code,
    message: body.error?.message,
    httpStatus: body.error?.data?.httpStatus,
  };
}

/** Asserts the tRPC error code (and, when given, the exact message). */
export function expectTrpcError(
  response: LightMyRequestResponse,
  code: string,
  message?: string,
): void {
  const error = trpcError(response);
  expect(error.code).toBe(code);
  if (message !== undefined) expect(error.message).toBe(message);
}

/** `POST /api/trpc/presence.update` at the current fake-clock instant. */
export function enterFix(
  rig: Rig,
  cookie: string,
  point: { lat: number; lng: number },
  accuracy = 12,
): Promise<LightMyRequestResponse> {
  return mutateRaw(rig, cookie, 'presence.update', {
    ...point,
    accuracy,
    at: rig.clock.now(),
  });
}

function bboxAround(point: { lat: number; lng: number }, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

export function snapshot(
  rig: Rig,
  cookie: string,
  point: { lat: number; lng: number },
): Promise<PresenceSnapshotOutput> {
  return queryRaw(rig, cookie, 'presence.snapshot', { bbox: bboxAround(point) }).then((response) =>
    readData<PresenceSnapshotOutput>(response),
  );
}

export function ghostCard(
  rig: Rig,
  cookie: string,
  ghostId: string,
): Promise<LightMyRequestResponse> {
  return queryRaw(rig, cookie, 'people.ghost', { ghostId });
}

/** `ghostIdFor(userId, today)` with the app's derived ghost key. */
export function ghostIdAt(userId: string, day: string): string {
  return ghostIdFor(userId, day, KEYS.ghost);
}

/** `ghostIdFor(userId, the rig's current Taipei day)`. */
export function ghostIdOf(rig: Rig, userId: string): string {
  return ghostIdAt(userId, taipeiDay(rig.clock.now()));
}

/** `dailyAlias(userId, day)` with the app's derived alias key. */
export function aliasFor(userId: string, day: string): string {
  return dailyAlias(userId, day, KEYS.alias);
}

export function addFriend(h: DbHandle, a: string, b: string, since = NOW): void {
  const [low, high] = a < b ? [a, b] : [b, a];
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: since,
  });
}

export interface IntentOptions {
  foodKey?: FoodKey;
  untilAt: number;
  seats?: number;
  audience?: 'nearby' | 'friends';
  /** The instant the old active intent is ended and this one starts. */
  at?: number;
}

/** Ends the user's active intent and inserts a new one. */
export function setIntent(h: DbHandle, userId: string, opts: IntentOptions): string {
  const at = opts.at ?? NOW;
  h.sqlite
    .prepare('UPDATE intents SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL')
    .run(at, userId);
  const id = nextId();
  insertRow(h.sqlite, 'intents', {
    id,
    user_id: userId,
    food_key: opts.foodKey ?? 'ramen',
    until_at: opts.untilAt,
    seats: opts.seats ?? 2,
    audience: opts.audience ?? 'nearby',
    ended_at: null,
    created_at: at,
  });
  return id;
}

export interface MessageRequestOptions {
  from: string;
  to: string;
  intentId?: string | null;
  body?: string;
  status?: 'pending' | 'accepted' | 'deleted';
  decidedAt?: number | null;
  createdAt?: number;
}

export function addMessageRequest(h: DbHandle, opts: MessageRequestOptions): string {
  const id = nextId();
  insertRow(h.sqlite, 'message_requests', {
    id,
    from_user_id: opts.from,
    to_user_id: opts.to,
    intent_id: opts.intentId ?? null,
    body: opts.body ?? '嗨',
    status: opts.status ?? 'pending',
    decided_at: opts.decidedAt ?? null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

export interface FriendRequestOptions {
  from: string;
  to: string;
  status?: 'pending' | 'accepted' | 'declined' | 'cancelled';
  decidedAt?: number | null;
  createdAt?: number;
}

export function addFriendRequest(h: DbHandle, opts: FriendRequestOptions): string {
  const id = nextId();
  insertRow(h.sqlite, 'friend_requests', {
    id,
    from_user_id: opts.from,
    to_user_id: opts.to,
    status: opts.status ?? 'pending',
    decided_at: opts.decidedAt ?? null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

/** A DM with both members and no messages. */
export function createDm(h: DbHandle, a: string, b: string, at = NOW): string {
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

export interface ReportOptions {
  reporterId: string;
  targetUserId: string;
  status?: 'open' | 'actioned' | 'dismissed';
  reason?: 'harass' | 'scam' | 'inappropriate' | 'impersonation' | 'other';
  createdAt?: number;
}

/** Inserts a `user` report row directly (for boundary timestamps/statuses). */
export function addReport(h: DbHandle, opts: ReportOptions): string {
  const id = nextId();
  insertRow(h.sqlite, 'reports', {
    id,
    reporter_id: opts.reporterId,
    target_kind: 'user',
    target_id: opts.targetUserId,
    target_user_id: opts.targetUserId,
    reason: opts.reason ?? 'other',
    note: null,
    status: opts.status ?? 'open',
    resolved_at: null,
    resolver_id: null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

export interface PreciseShareOptions {
  userId: string;
  targetId: string;
  startedAt?: number;
  endsAt?: number;
}

/** An active precise share from `userId` to `targetId`. */
export function addPreciseShare(h: DbHandle, opts: PreciseShareOptions): string {
  const id = nextId();
  const startedAt = opts.startedAt ?? NOW - 2 * DAY_MS;
  insertRow(h.sqlite, 'precise_shares', {
    id,
    user_id: opts.userId,
    meal_id: null,
    started_at: startedAt,
    ends_at: opts.endsAt ?? NOW + 3_600_000,
    stopped_at: null,
    created_at: startedAt,
  });
  insertRow(h.sqlite, 'precise_share_targets', {
    share_id: id,
    friend_id: opts.targetId,
    created_at: startedAt,
  });
  return id;
}

export interface RecordedPublish {
  userId: string;
  event: ServerEvent;
}

export interface PublisherSpy {
  readonly entries: readonly RecordedPublish[];
  callsFor(userId: string): ServerEvent[];
  countFor(userId: string): number;
  restore(): void;
}

/**
 * Records every `EventHub.publishToUser` while leaving delivery untouched.
 * Tests assert which users got which events (especially that nobody leaks an
 * event to the wrong person).
 */
export function spyPublishes(): PublisherSpy {
  const spy = vi.spyOn(EventHub.prototype, 'publishToUser');
  restoreSpy = () => spy.mockRestore();
  const entries = (): RecordedPublish[] =>
    spy.mock.calls.map(([userId, event]) => ({ userId, event }));
  return {
    get entries() {
      return entries();
    },
    callsFor(userId: string) {
      return entries()
        .filter((entry) => entry.userId === userId)
        .map((entry) => entry.event);
    },
    countFor(userId: string) {
      return entries().filter((entry) => entry.userId === userId).length;
    },
    restore() {
      spy.mockRestore();
      restoreSpy = null;
    },
  };
}

/** Events of one type received by a user. */
export function eventsOfType<T extends ServerEvent['type']>(
  spy: PublisherSpy,
  userId: string,
  type: T,
): Array<Extract<ServerEvent, { type: T }>> {
  return spy
    .callsFor(userId)
    .filter((event): event is Extract<ServerEvent, { type: T }> => event.type === type);
}
