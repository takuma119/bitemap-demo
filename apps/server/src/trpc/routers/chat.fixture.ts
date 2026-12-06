/**
 * Shared fixtures for the WP3.6 conversation and safety tests: an in-memory
 * DB on a fake clock, callers sharing one event hub, and seeders for users,
 * friendships, DMs, meal chats and messages.
 */
import {
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  type FakeClock,
} from '@bitemap/shared';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow } from '../../db/test-fixtures';
import { createRuntimeIds } from '../../ids';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase, seedPlacesFixture } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { dmKey } from '../../social/relations';
import type { Context } from '../context';
import { appRouter } from '../root';

/** Monday 12:00 Taipei, the frozen instant every test starts from. */
export const NOW = Date.parse('2026-12-07T12:00:00+08:00');

const handles: DbHandle[] = [];
const fixtureIds = createIdFactory(fixedClock(NOW), mulberry32(0x63686174));
let userSerial = 0;

/** Closes every DB this module opened (call from `afterAll`). */
export function closeFixtures(): void {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
}

export interface TestServer {
  h: DbHandle;
  clock: FakeClock;
  hub: EventHub;
  caller: (userId: string | null) => ReturnType<typeof appRouter.createCaller>;
}

export interface ServerOptions {
  now?: number;
  mockWorld?: boolean;
  seedMock?: boolean;
}

/** A migrated in-memory DB plus callers that share one clock, hub and store. */
export function makeServer(options: ServerOptions = {}): TestServer {
  const now = options.now ?? NOW;
  const h = createTestDb();
  handles.push(h);
  seedBase(h);
  if (options.seedMock === true) seedMock(h, { now, seed: MOCK_SEED });
  else seedPlacesFixture(h);
  const clock = createFakeClock(now);
  const hub = new EventHub({ clock });
  const presence = new PresenceStore({ clock });
  const base: Context = {
    userId: null,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub,
    h,
    presence,
    clock,
    ...(options.mockWorld === undefined ? {} : { mockWorld: options.mockWorld }),
  };
  return {
    h,
    clock,
    hub,
    caller: (userId) => appRouter.createCaller({ ...base, userId }),
  };
}

/** Inserts a user with a profile and the given display name. */
export function addUser(h: DbHandle, displayName = '測試使用者'): string {
  const userId = createUserWithProfile(h.sqlite, { id: fixtureIds.next() });
  userSerial += 1;
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ?, handle = ? WHERE user_id = ?')
    .run(displayName, `user${String(userSerial).padStart(2, '0')}`, userId);
  return userId;
}

/** Inserts the friendship row the pair's helpers expect. */
export function addFriend(h: DbHandle, a: string, b: string, since = NOW): void {
  const [low, high] = a < b ? [a, b] : [b, a];
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: since,
  });
}

/** Creates a DM with both members; `lastRead` seeds a read pointer per user. */
export function createDm(
  h: DbHandle,
  a: string,
  b: string,
  opts: { at?: number; lastRead?: Record<string, string | null> } = {},
): string {
  const id = fixtureIds.next();
  const at = opts.at ?? NOW;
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
      last_read_message_id: opts.lastRead?.[userId] ?? null,
      muted: 0,
      joined_at: at,
      left_at: null,
      created_at: at,
    });
  }
  return id;
}

export interface MealChatOptions {
  hostId: string;
  memberIds: readonly string[];
  state?: 'choosing' | 'decided' | 'done' | 'expired' | 'cancelled';
  meetAt?: number;
  title?: string;
  placeId?: string | null;
  isMock?: boolean;
  at?: number;
}

/** Creates a joined meal plus its `meal` conversation and members. */
export function createMealChat(
  h: DbHandle,
  options: MealChatOptions,
): { conversationId: string; mealId: string } {
  const mealId = fixtureIds.next();
  const at = options.at ?? NOW;
  const memberIds = [options.hostId, ...options.memberIds];
  insertRow(h.sqlite, 'meals', {
    id: mealId,
    host_user_id: options.hostId,
    title: options.title ?? '一起吃',
    meet_at: options.meetAt ?? NOW,
    meet_lat: 24.956,
    meet_lng: 121.24,
    meet_label: '校門口',
    meet_spot_id: null,
    mode: 'fixed',
    place_id: options.placeId ?? null,
    state: options.state ?? 'decided',
    budget_max: null,
    open_to_nearby: 0,
    approval_required: 0,
    women_only: 0,
    same_school_only: 0,
    capacity: 5,
    deck_round: 1,
    decided_at: options.state === 'decided' ? at : null,
    decision_kind: options.state === 'decided' ? 'fixed' : null,
    roulette_seed: null,
    spin_start_at: null,
    done_at: null,
    is_mock: options.isMock === false ? 0 : 1,
    updated_at: at,
    version: 1,
    created_at: at,
  });
  memberIds.forEach((userId, index) => {
    insertRow(h.sqlite, 'meal_members', {
      meal_id: mealId,
      member_key: `u:${userId}`,
      user_id: userId,
      guest_id: null,
      role: index === 0 ? 'host' : 'member',
      status: 'joined',
      joined_at: at,
      swipe_done_at: null,
      eta_min: null,
      eta_at: null,
      arrived_at: null,
      arrival_method: null,
      created_at: at,
    });
  });
  const conversationId = fixtureIds.next();
  insertRow(h.sqlite, 'conversations', {
    id: conversationId,
    kind: 'meal',
    meal_id: mealId,
    dm_key: null,
    last_message_at: at,
    created_at: at,
  });
  for (const userId of memberIds) {
    insertRow(h.sqlite, 'conversation_members', {
      conversation_id: conversationId,
      member_key: `u:${userId}`,
      last_read_message_id: null,
      muted: 0,
      joined_at: at,
      left_at: null,
      created_at: at,
    });
  }
  return { conversationId, mealId };
}

/** Inserts a message and bumps the conversation's last activity. */
export function addMessage(
  h: DbHandle,
  conversationId: string,
  senderKey: string | null,
  body: string,
  opts: { at?: number; kind?: 'text' | 'system' | 'quick' } = {},
): string {
  const id = fixtureIds.next();
  const at = opts.at ?? NOW;
  insertRow(h.sqlite, 'messages', {
    id,
    conversation_id: conversationId,
    sender_key: senderKey,
    kind: opts.kind ?? (senderKey === null ? 'system' : 'text'),
    body,
    client_id: null,
    created_at: at,
  });
  h.sqlite
    .prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?')
    .run(at, conversationId);
  return id;
}

/** A fresh well-formed client id for `conversations.send`. */
export function newClientId(): string {
  return createRuntimeIds(fixedClock(NOW)).next();
}

/** The id of a seeded place, for plan cards. */
export function anyPlaceId(h: DbHandle): string {
  const row = h.sqlite.prepare('SELECT id FROM places ORDER BY name LIMIT 1').get() as {
    id: string;
  };
  return row.id;
}

/** Drains `n` events from a hub subscription. */
export async function take<T>(iterator: AsyncGenerator<T, void, void>, n: number): Promise<T[]> {
  const out: T[] = [];
  for (let index = 0; index < n; index += 1) {
    const next = await iterator.next();
    if (next.done === true) break;
    out.push(next.value);
  }
  return out;
}
