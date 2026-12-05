import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from './index';
import {
  createMeal,
  createMealMember,
  createMealWithHost,
  createPlace,
  createUser,
  foreignKeys,
  insertRow,
  num,
  one,
  parseSpecTables,
  primaryKey,
  sqliteErrorCode,
  validRow,
} from './test-fixtures';

const TABLE_NAMES = parseSpecTables().map((table) => table.name);

interface FkPolicy {
  key: string;
  actions: string[];
}

const CASCADE = ['CASCADE'];
const SET_NULL = ['SET NULL'];
const RESTRICT = ['RESTRICT', 'NO ACTION'];

function fk(child: string, parent: string, actions: string[]): FkPolicy {
  return { key: `${child}->${parent}`, actions };
}

/** The one schema-wide foreign key contract from the WP0.6 brief. */
const POLICY: FkPolicy[] = [
  // Cascades to users(id).
  fk('mock_personas.user_id', 'users.id', CASCADE),
  fk('sessions.user_id', 'users.id', CASCADE),
  fk('identities.user_id', 'users.id', CASCADE),
  fk('profiles.user_id', 'users.id', CASCADE),
  fk('profile_taste_tags.user_id', 'users.id', CASCADE),
  fk('school_verifications.user_id', 'users.id', CASCADE),
  fk('place_edits.user_id', 'users.id', CASCADE),
  fk('place_tag_votes.user_id', 'users.id', CASCADE),
  fk('place_reports.user_id', 'users.id', CASCADE),
  fk('favorites.user_id', 'users.id', CASCADE),
  fk('recent_searches.user_id', 'users.id', CASCADE),
  fk('visits.user_id', 'users.id', CASCADE),
  fk('friendships.user_low', 'users.id', CASCADE),
  fk('friendships.user_high', 'users.id', CASCADE),
  fk('friend_requests.from_user_id', 'users.id', CASCADE),
  fk('friend_requests.to_user_id', 'users.id', CASCADE),
  fk('blocks.blocker_id', 'users.id', CASCADE),
  fk('blocks.blocked_id', 'users.id', CASCADE),
  fk('reports.reporter_id', 'users.id', CASCADE),
  fk('message_requests.from_user_id', 'users.id', CASCADE),
  fk('message_requests.to_user_id', 'users.id', CASCADE),
  fk('intents.user_id', 'users.id', CASCADE),
  fk('meals.host_user_id', 'users.id', CASCADE),
  fk('meal_members.user_id', 'users.id', CASCADE),
  fk('meal_invites.from_user_id', 'users.id', CASCADE),
  fk('meal_invites.to_user_id', 'users.id', CASCADE),
  fk('meal_links.created_by', 'users.id', CASCADE),
  fk('ledger.user_id', 'users.id', CASCADE),
  fk('checkins.user_id', 'users.id', CASCADE),
  fk('user_items.user_id', 'users.id', CASCADE),
  fk('precise_shares.user_id', 'users.id', CASCADE),
  fk('precise_share_targets.friend_id', 'users.id', CASCADE),
  fk('safety_contacts.user_id', 'users.id', CASCADE),
  fk('notifications.user_id', 'users.id', CASCADE),
  fk('push_subscriptions.user_id', 'users.id', CASCADE),
  // Nullable links to users(id).
  fk('places.created_by', 'users.id', SET_NULL),
  fk('place_edits.reverted_by', 'users.id', SET_NULL),
  fk('place_photos.user_id', 'users.id', SET_NULL),
  fk('reports.target_user_id', 'users.id', SET_NULL),
  fk('reports.resolver_id', 'users.id', SET_NULL),
  fk('audit_log.actor_id', 'users.id', SET_NULL),
  // Places.
  fk('place_edits.place_id', 'places.id', CASCADE),
  fk('place_tag_votes.place_id', 'places.id', CASCADE),
  fk('place_hours.place_id', 'places.id', CASCADE),
  fk('place_photos.place_id', 'places.id', CASCADE),
  fk('place_reports.place_id', 'places.id', CASCADE),
  fk('place_stats.place_id', 'places.id', CASCADE),
  fk('favorites.place_id', 'places.id', CASCADE),
  fk('visits.place_id', 'places.id', CASCADE),
  fk('meal_candidates.place_id', 'places.id', CASCADE),
  fk('meal_swipes.place_id', 'places.id', CASCADE),
  fk('meal_roulette.place_id', 'places.id', CASCADE),
  fk('meals.place_id', 'places.id', SET_NULL),
  // Towns, schools and spots.
  fk('town_zones.town_id', 'towns.id', CASCADE),
  fk('town_spots.town_id', 'towns.id', CASCADE),
  fk('places.town_id', 'towns.id', SET_NULL),
  fk('profiles.town_id', 'towns.id', SET_NULL),
  fk('profiles.school_id', 'schools.id', SET_NULL),
  fk('meals.meet_spot_id', 'town_spots.id', SET_NULL),
  // Meals.
  fk('meal_food_filters.meal_id', 'meals.id', CASCADE),
  fk('meal_members.meal_id', 'meals.id', CASCADE),
  fk('meal_guests.meal_id', 'meals.id', CASCADE),
  fk('meal_candidates.meal_id', 'meals.id', CASCADE),
  fk('meal_swipes.meal_id', 'meals.id', CASCADE),
  fk('meal_roulette.meal_id', 'meals.id', CASCADE),
  fk('meal_invites.meal_id', 'meals.id', CASCADE),
  fk('meal_links.meal_id', 'meals.id', CASCADE),
  fk('conversations.meal_id', 'meals.id', CASCADE),
  fk('visits.meal_id', 'meals.id', SET_NULL),
  fk('precise_shares.meal_id', 'meals.id', SET_NULL),
  fk('meal_members.guest_id', 'meal_guests.id', CASCADE),
  // Composite: a swipe belongs to one member of that meal.
  fk('meal_swipes.meal_id', 'meal_members.meal_id', CASCADE),
  fk('meal_swipes.member_key', 'meal_members.member_key', CASCADE),
  // Conversations and messages.
  fk('conversation_members.conversation_id', 'conversations.id', CASCADE),
  fk('messages.conversation_id', 'conversations.id', CASCADE),
  fk('conversation_members.last_read_message_id', 'messages.id', SET_NULL),
  // Remaining parents.
  fk('message_requests.intent_id', 'intents.id', SET_NULL),
  fk('precise_share_targets.share_id', 'precise_shares.id', CASCADE),
  fk('user_items.item_id', 'items.id', RESTRICT),
];

const POLYMORPHIC_COLUMNS = [
  'ledger.ref_id',
  'notifications.ref_id',
  'reports.target_id',
  'messages.sender_key',
  'conversation_members.member_key',
];

let handle: DbHandle | undefined;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

beforeEach(() => {
  handle = createTestDb();
});

afterEach(() => {
  handle?.close();
  handle = undefined;
});

function expectForeignKeyError(fn: () => unknown, label: string): void {
  try {
    fn();
  } catch (error) {
    expect(sqliteErrorCode(error as Error), label).toBe('SQLITE_CONSTRAINT_FOREIGNKEY');
    return;
  }
  throw new Error(`${label}: expected a foreign key error`);
}

function count(sql: string, ...params: Array<string | number | null>): number {
  return num(one(db().sqlite, sql, ...params)['c']);
}

describe('foreign key schema policy', () => {
  it('matches the exact policy table and nothing else', () => {
    const sqlite = db().sqlite;
    const parentPrimaryKeys = new Map<string, string[]>();
    for (const table of TABLE_NAMES) {
      parentPrimaryKeys.set(table, primaryKey(sqlite, table));
    }

    const actual: Array<{ key: string; action: string }> = [];
    for (const table of TABLE_NAMES) {
      for (const row of foreignKeys(sqlite, table)) {
        const to = row.to ?? parentPrimaryKeys.get(row.table)?.[0] ?? '?';
        actual.push({ key: `${table}.${row.from}->${row.table}.${to}`, action: row.on_delete });
      }
    }

    const actualKeys = new Set(actual.map((row) => row.key));
    const expectedKeys = new Set(POLICY.map((entry) => entry.key));
    expect([...actualKeys].sort()).toEqual([...expectedKeys].sort());

    for (const row of actual) {
      const entry = POLICY.find((candidate) => candidate.key === row.key);
      expect(entry, `unexpected foreign key ${row.key}`).toBeDefined();
      if (entry !== undefined) {
        expect(entry.actions, row.key).toContain(row.action);
      }
    }
  });

  it('leaves polymorphic references without foreign keys', () => {
    const sqlite = db().sqlite;
    const actualKeys = new Set<string>();
    for (const table of TABLE_NAMES) {
      for (const row of foreignKeys(sqlite, table)) {
        actualKeys.add(`${table}.${row.from}`);
      }
    }
    for (const column of POLYMORPHIC_COLUMNS) {
      const asChild = [...actualKeys].filter((key) => key === column);
      expect(asChild, `${column} must not have a foreign key`).toEqual([]);
    }
  });
});

describe('foreign key behaviour', () => {
  it('rejects children whose parent is missing', () => {
    const samples = [
      'sessions',
      'profiles',
      'place_hours',
      'visits',
      'meal_members',
      'messages',
      'ledger',
      'precise_share_targets',
    ];
    for (const table of samples) {
      expectForeignKeyError(
        () => insertRow(db().sqlite, table, validRow(table)),
        `${table} with missing parents`,
      );
    }
  });

  it('cascades and nulls a deleted user', () => {
    const sqlite = db().sqlite;
    const victim = createUser(sqlite);
    insertRow(sqlite, 'sessions', validRow('sessions', { userId: victim }));
    insertRow(sqlite, 'profiles', validRow('profiles', { userId: victim }));
    const place = createPlace(sqlite, { createdBy: victim });
    insertRow(sqlite, 'visits', validRow('visits', { userId: victim, placeId: place }));
    insertRow(sqlite, 'ledger', validRow('ledger', { userId: victim }));
    const host = createUser(sqlite);
    const { mealId } = createMealWithHost(sqlite, host);
    createMealMember(sqlite, mealId, victim, { role: 'member' });
    insertRow(sqlite, 'audit_log', validRow('audit_log', { userId: victim }));

    sqlite.prepare('DELETE FROM users WHERE id = ?').run(victim);

    expect(count('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?', victim)).toBe(0);
    expect(count('SELECT COUNT(*) AS c FROM profiles WHERE user_id = ?', victim)).toBe(0);
    expect(count('SELECT COUNT(*) AS c FROM visits WHERE user_id = ?', victim)).toBe(0);
    expect(count('SELECT COUNT(*) AS c FROM ledger WHERE user_id = ?', victim)).toBe(0);
    expect(count('SELECT COUNT(*) AS c FROM meal_members WHERE user_id = ?', victim)).toBe(0);
    expect(
      one(sqlite, 'SELECT created_by FROM places WHERE id = ?', place)['created_by'],
    ).toBeNull();
    expect(one(sqlite, 'SELECT actor_id FROM audit_log')['actor_id']).toBeNull();
  });

  it('cascades place hours and nulls a meal reference when a place is deleted', () => {
    const sqlite = db().sqlite;
    const place = createPlace(sqlite);
    insertRow(sqlite, 'place_hours', validRow('place_hours', { placeId: place }));
    const host = createUser(sqlite);
    const mealId = createMeal(sqlite, host, { placeId: place });

    sqlite.prepare('DELETE FROM places WHERE id = ?').run(place);

    expect(count('SELECT COUNT(*) AS c FROM place_hours WHERE place_id = ?', place)).toBe(0);
    expect(one(sqlite, 'SELECT place_id FROM meals WHERE id = ?', mealId)['place_id']).toBeNull();
  });

  it('cascades a meal conversation and its messages when a meal is deleted', () => {
    const sqlite = db().sqlite;
    const host = createUser(sqlite);
    const mealId = createMeal(sqlite, host);
    const conversationId = randomUUID();
    insertRow(sqlite, 'conversations', {
      ...validRow('conversations', { conversationId }),
      kind: 'meal',
      meal_id: mealId,
      dm_key: null,
    });
    insertRow(sqlite, 'messages', validRow('messages', { conversationId }));

    sqlite.prepare('DELETE FROM meals WHERE id = ?').run(mealId);

    expect(count('SELECT COUNT(*) AS c FROM conversations WHERE id = ?', conversationId)).toBe(0);
    expect(
      count('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?', conversationId),
    ).toBe(0);
  });

  it('refuses to delete an item someone owns', () => {
    const sqlite = db().sqlite;
    const user = createUser(sqlite);
    const itemId = `hat:${randomUUID()}`;
    insertRow(sqlite, 'items', validRow('items', { itemId }));
    insertRow(sqlite, 'user_items', validRow('user_items', { userId: user, itemId }));

    expectForeignKeyError(
      () => sqlite.prepare('DELETE FROM items WHERE id = ?').run(itemId),
      'deleting an owned item',
    );
  });
});
