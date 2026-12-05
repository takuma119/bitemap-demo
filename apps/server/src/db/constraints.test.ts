import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from './index';
import {
  attemptInsert,
  createConversationWithMessage,
  createMeal,
  createMealWithHost,
  createPlace,
  createUser,
  insertRow,
  num,
  one,
  sqliteErrorCode,
  validRow,
  type InsertAttempt,
  type RowValues,
} from './test-fixtures';

let handle: DbHandle | undefined;

function sqlite(): DbHandle['sqlite'] {
  if (handle === undefined) throw new Error('database was not created');
  return handle.sqlite;
}

beforeEach(() => {
  handle = createTestDb();
});

afterEach(() => {
  handle?.close();
  handle = undefined;
});

function expectAccepted(table: string, values: RowValues, label: string): void {
  const result = attemptInsert(sqlite(), table, values);
  expect(result.ok, `${label}: ${result.error?.message ?? ''}`).toBe(true);
}

function expectRejected(result: InsertAttempt, code: string, label: string): void {
  expect(result.ok, label).toBe(false);
  if (result.error === undefined) throw new Error(`${label}: no error was thrown`);
  expect(sqliteErrorCode(result.error), label).toBe(code);
}

function expectRejectedWith(table: string, values: RowValues, code: string, label: string): void {
  expectRejected(attemptInsert(sqlite(), table, values), code, label);
}

function count(sql: string, ...params: Array<string | number | null>): number {
  return num(one(sqlite(), sql, ...params)['c']);
}

describe('partial unique constraints', () => {
  it('visits: one counted row per user, place and day', () => {
    const user = createUser(sqlite());
    const place = createPlace(sqlite());
    const visit = (overrides: RowValues = {}): RowValues => ({
      ...validRow('visits', { userId: user, placeId: place }),
      ...overrides,
    });

    insertRow(sqlite(), 'visits', visit());
    expectRejectedWith('visits', visit(), 'SQLITE_CONSTRAINT_UNIQUE', 'second counted visit');
    insertRow(sqlite(), 'visits', visit({ status: 'voided' }));
    insertRow(sqlite(), 'visits', visit({ status: 'dwelling' }));
    insertRow(sqlite(), 'visits', visit({ status: 'dwelling' }));
    expect(count('SELECT COUNT(*) AS c FROM visits')).toBe(4);
  });

  it('message_requests: one pending request per direction', () => {
    const from = createUser(sqlite());
    const to = createUser(sqlite());
    const request = (overrides: RowValues = {}): RowValues => ({
      ...validRow('message_requests', { userId: from, otherUserId: to }),
      ...overrides,
    });

    insertRow(sqlite(), 'message_requests', request());
    expectRejectedWith(
      'message_requests',
      request(),
      'SQLITE_CONSTRAINT_UNIQUE',
      'second pending request',
    );
    insertRow(sqlite(), 'message_requests', request({ status: 'deleted' }));
    expect(count('SELECT COUNT(*) AS c FROM message_requests')).toBe(2);
  });

  it('intents: one active intent per user', () => {
    const user = createUser(sqlite());
    const intent = (overrides: RowValues = {}): RowValues => ({
      ...validRow('intents', { userId: user }),
      ...overrides,
    });

    insertRow(sqlite(), 'intents', intent());
    expectRejectedWith('intents', intent(), 'SQLITE_CONSTRAINT_UNIQUE', 'second active intent');
    insertRow(sqlite(), 'intents', intent({ ended_at: 1_800_000_000_000 }));
    expect(count('SELECT COUNT(*) AS c FROM intents')).toBe(2);
  });
});

describe('unique constraints', () => {
  it('users.phone_e164: unique when present, many NULLs allowed', () => {
    insertRow(sqlite(), 'users', { ...validRow('users'), phone_e164: null });
    insertRow(sqlite(), 'users', { ...validRow('users'), phone_e164: null });
    expect(count('SELECT COUNT(*) AS c FROM users')).toBe(2);

    const phone = '+886911111111';
    createUser(sqlite(), { phone_e164: phone });
    expectRejectedWith(
      'users',
      { ...validRow('users'), phone_e164: phone },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate phone',
    );
  });

  it('profiles.handle', () => {
    const first = createUser(sqlite());
    const second = createUser(sqlite());
    insertRow(sqlite(), 'profiles', validRow('profiles', { userId: first, handle: 'same' }));
    expectRejectedWith(
      'profiles',
      validRow('profiles', { userId: second, handle: 'same' }),
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate handle',
    );
  });

  it('sessions.token_hash', () => {
    const first = createUser(sqlite());
    const second = createUser(sqlite());
    const token = randomUUID();
    insertRow(sqlite(), 'sessions', {
      ...validRow('sessions', { userId: first }),
      token_hash: token,
    });
    expectRejectedWith(
      'sessions',
      { ...validRow('sessions', { userId: second }), token_hash: token },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate session token',
    );
  });

  it('identities(provider, subject)', () => {
    const first = createUser(sqlite());
    const second = createUser(sqlite());
    const subject = randomUUID();
    insertRow(sqlite(), 'identities', {
      ...validRow('identities', { userId: first }),
      subject,
    });
    expectRejectedWith(
      'identities',
      { ...validRow('identities', { userId: second }), subject },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate identity',
    );
  });

  it('towns.slug', () => {
    insertRow(sqlite(), 'towns', { ...validRow('towns'), slug: 'same' });
    expectRejectedWith(
      'towns',
      { ...validRow('towns'), slug: 'same' },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate town slug',
    );
  });

  it('schools.email_domain', () => {
    insertRow(sqlite(), 'schools', { ...validRow('schools'), email_domain: 'same.edu.tw' });
    expectRejectedWith(
      'schools',
      { ...validRow('schools'), email_domain: 'same.edu.tw' },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate school domain',
    );
  });

  it('conversations.meal_id', () => {
    const host = createUser(sqlite());
    const mealId = createMeal(sqlite(), host);
    const conversation = (): RowValues => ({
      ...validRow('conversations'),
      kind: 'meal',
      meal_id: mealId,
      dm_key: null,
    });
    insertRow(sqlite(), 'conversations', conversation());
    expectRejectedWith(
      'conversations',
      conversation(),
      'SQLITE_CONSTRAINT_UNIQUE',
      'second conversation for a meal',
    );
  });

  it('conversations.dm_key', () => {
    const dmKey = `${randomUUID()}|${randomUUID()}`;
    insertRow(sqlite(), 'conversations', { ...validRow('conversations'), dm_key: dmKey });
    expectRejectedWith(
      'conversations',
      { ...validRow('conversations'), dm_key: dmKey },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate dm_key',
    );
  });

  it('messages(conversation_id, client_id), with repeated NULLs allowed', () => {
    const { conversationId } = createConversationWithMessage(sqlite());
    const clientId = randomUUID();
    insertRow(sqlite(), 'messages', {
      ...validRow('messages', { conversationId }),
      client_id: clientId,
    });
    expectRejectedWith(
      'messages',
      { ...validRow('messages', { conversationId }), client_id: clientId },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate client id',
    );
    insertRow(sqlite(), 'messages', {
      ...validRow('messages', { conversationId }),
      client_id: null,
    });
    insertRow(sqlite(), 'messages', {
      ...validRow('messages', { conversationId }),
      client_id: null,
    });
  });

  it('ledger(user_id, currency, reason, ref_type, ref_id)', () => {
    const user = createUser(sqlite());
    const refId = randomUUID();
    const row = (): RowValues => ({
      ...validRow('ledger', { userId: user }),
      ref_id: refId,
    });
    insertRow(sqlite(), 'ledger', row());
    expectRejectedWith('ledger', row(), 'SQLITE_CONSTRAINT_UNIQUE', 'duplicate ledger reference');
  });

  it('push_subscriptions.endpoint', () => {
    const first = createUser(sqlite());
    const second = createUser(sqlite());
    const endpoint = 'https://push.example.invalid/one';
    insertRow(sqlite(), 'push_subscriptions', {
      ...validRow('push_subscriptions', { userId: first }),
      endpoint,
    });
    expectRejectedWith(
      'push_subscriptions',
      { ...validRow('push_subscriptions', { userId: second }), endpoint },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate push endpoint',
    );
  });

  it('meal_guests.token_hash', () => {
    const host = createUser(sqlite());
    const mealId = createMeal(sqlite(), host);
    const token = randomUUID();
    insertRow(sqlite(), 'meal_guests', {
      ...validRow('meal_guests', { mealId }),
      token_hash: token,
    });
    expectRejectedWith(
      'meal_guests',
      { ...validRow('meal_guests', { mealId }), token_hash: token },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate guest token',
    );
  });

  it('meal_links.token_hash', () => {
    const host = createUser(sqlite());
    const mealId = createMeal(sqlite(), host);
    const token = randomUUID();
    insertRow(sqlite(), 'meal_links', {
      ...validRow('meal_links', { mealId, userId: host }),
      token_hash: token,
    });
    expectRejectedWith(
      'meal_links',
      { ...validRow('meal_links', { mealId, userId: host }), token_hash: token },
      'SQLITE_CONSTRAINT_UNIQUE',
      'duplicate meal link token',
    );
  });
});

describe('range checks (±1 around each bound)', () => {
  it('profile_taste_tags.position is 0–2', () => {
    const user = createUser(sqlite());
    for (const position of [0, 2]) {
      expectAccepted(
        'profile_taste_tags',
        { ...validRow('profile_taste_tags', { userId: user }), position },
        `position ${position}`,
      );
    }
    for (const position of [-1, 3]) {
      expectRejectedWith(
        'profile_taste_tags',
        { ...validRow('profile_taste_tags', { userId: user }), position },
        'SQLITE_CONSTRAINT_CHECK',
        `position ${position}`,
      );
    }
  });

  it('intents.seats is 1–3', () => {
    const user = createUser(sqlite());
    for (const seats of [1, 3]) {
      expectAccepted(
        'intents',
        { ...validRow('intents', { userId: user }), seats },
        `seats ${seats}`,
      );
    }
    for (const seats of [0, 4]) {
      expectRejectedWith(
        'intents',
        { ...validRow('intents', { userId: user }), seats },
        'SQLITE_CONSTRAINT_CHECK',
        `seats ${seats}`,
      );
    }
  });

  it('place_hours bounds and ordering', () => {
    const place = createPlace(sqlite());
    const hours = (overrides: RowValues): RowValues => ({
      ...validRow('place_hours', { placeId: place }),
      ...overrides,
    });

    for (const weekday of [0, 6]) {
      expectAccepted('place_hours', hours({ weekday }), `weekday ${weekday}`);
    }
    for (const weekday of [-1, 7]) {
      expectRejectedWith(
        'place_hours',
        hours({ weekday }),
        'SQLITE_CONSTRAINT_CHECK',
        `weekday ${weekday}`,
      );
    }

    expectAccepted('place_hours', hours({ open_min: 0, close_min: 1 }), 'open_min 0');
    expectAccepted('place_hours', hours({ open_min: 1439, close_min: 1440 }), 'open_min 1439');
    expectRejectedWith(
      'place_hours',
      hours({ open_min: -1 }),
      'SQLITE_CONSTRAINT_CHECK',
      'open_min -1',
    );
    expectRejectedWith(
      'place_hours',
      hours({ open_min: 1440, close_min: 1441 }),
      'SQLITE_CONSTRAINT_CHECK',
      'open_min 1440',
    );

    for (const closeMin of [1, 2880]) {
      const openMin = closeMin === 1 ? 0 : 1439;
      expectAccepted(
        'place_hours',
        hours({ open_min: openMin, close_min: closeMin }),
        `close_min ${closeMin}`,
      );
    }
    expectRejectedWith(
      'place_hours',
      hours({ open_min: 0, close_min: 0 }),
      'SQLITE_CONSTRAINT_CHECK',
      'close_min 0',
    );
    expectRejectedWith(
      'place_hours',
      hours({ open_min: 1439, close_min: 2881 }),
      'SQLITE_CONSTRAINT_CHECK',
      'close_min 2881',
    );

    expectRejectedWith(
      'place_hours',
      hours({ open_min: 600, close_min: 600 }),
      'SQLITE_CONSTRAINT_CHECK',
      'close equal to open',
    );
    expectAccepted('place_hours', hours({ open_min: 600, close_min: 601 }), 'close above open');
  });

  it('meal_candidates.position is 0–5', () => {
    const host = createUser(sqlite());
    const { mealId } = createMealWithHost(sqlite(), host);
    const place = createPlace(sqlite());
    const candidate = (position: number): RowValues => ({
      ...validRow('meal_candidates', { mealId, placeId: place }),
      position,
    });
    for (const position of [0, 5]) {
      expectAccepted('meal_candidates', candidate(position), `position ${position}`);
    }
    for (const position of [-1, 6]) {
      expectRejectedWith(
        'meal_candidates',
        candidate(position),
        'SQLITE_CONSTRAINT_CHECK',
        `position ${position}`,
      );
    }
  });

  it('checkins.streak_index is 1–7', () => {
    const user = createUser(sqlite());
    const checkin = (streak: number): RowValues => ({
      ...validRow('checkins', { userId: user }),
      streak_index: streak,
    });
    for (const streak of [1, 7]) {
      expectAccepted('checkins', checkin(streak), `streak ${streak}`);
    }
    for (const streak of [0, 8]) {
      expectRejectedWith(
        'checkins',
        checkin(streak),
        'SQLITE_CONSTRAINT_CHECK',
        `streak ${streak}`,
      );
    }
  });
});

describe('0/1 boolean checks', () => {
  it('accepts 0 and 1 and rejects 2 on every boolean column', () => {
    const user = createUser(sqlite());
    const place = createPlace(sqlite());
    const host = createUser(sqlite());
    const { mealId } = createMealWithHost(sqlite(), host);
    const { conversationId } = createConversationWithMessage(sqlite());

    const cases: Array<{ table: string; column: string; row: RowValues }> = [
      { table: 'users', column: 'is_mock', row: validRow('users') },
      {
        table: 'visits',
        column: 'is_mock',
        row: validRow('visits', { userId: user, placeId: place }),
      },
      { table: 'places', column: 'is_mock', row: validRow('places') },
      {
        table: 'meals',
        column: 'is_mock',
        row: validRow('meals', { userId: host }),
      },
      {
        table: 'place_edits',
        column: 'held',
        row: validRow('place_edits', { userId: user, placeId: place }),
      },
      {
        table: 'conversation_members',
        column: 'muted',
        row: validRow('conversation_members', { conversationId, userId: user }),
      },
      {
        table: 'visits',
        column: 'comment_hidden',
        row: validRow('visits', { userId: user, placeId: place }),
      },
      {
        table: 'visits',
        column: 'spoofed',
        row: validRow('visits', { userId: user, placeId: place }),
      },
      {
        table: 'meal_swipes',
        column: 'liked',
        row: validRow('meal_swipes', { mealId, userId: host, placeId: place }),
      },
      { table: 'ledger', column: 'capped', row: validRow('ledger', { userId: user }) },
      {
        table: 'meals',
        column: 'open_to_nearby',
        row: validRow('meals', { userId: host }),
      },
      {
        table: 'meals',
        column: 'approval_required',
        row: validRow('meals', { userId: host }),
      },
      { table: 'meals', column: 'women_only', row: validRow('meals', { userId: host }) },
      {
        table: 'meals',
        column: 'same_school_only',
        row: validRow('meals', { userId: host }),
      },
      {
        table: 'profiles',
        column: 'deck_taught',
        row: validRow('profiles', { userId: user }),
      },
      {
        table: 'profiles',
        column: 'phone_searchable',
        row: validRow('profiles', { userId: user }),
      },
      {
        table: 'profiles',
        column: 'mock_visible',
        row: validRow('profiles', { userId: user }),
      },
      {
        table: 'profiles',
        column: 'demo_location_on',
        row: validRow('profiles', { userId: user }),
      },
      {
        table: 'safety_contacts',
        column: 'notify_after_meal',
        row: validRow('safety_contacts', { userId: user }),
      },
    ];

    for (const testCase of cases) {
      for (const value of [0, 1]) {
        expectAccepted(
          testCase.table,
          { ...testCase.row, [testCase.column]: value },
          `${testCase.table}.${testCase.column} = ${value}`,
        );
      }
      expectRejectedWith(
        testCase.table,
        { ...testCase.row, [testCase.column]: 2 },
        'SQLITE_CONSTRAINT_CHECK',
        `${testCase.table}.${testCase.column} = 2`,
      );
    }
  });
});

describe('cross-column checks', () => {
  it('friendships need user_low < user_high', () => {
    const low = createUser(sqlite(), { id: '00000000-0000-4000-8000-000000000001' });
    const high = createUser(sqlite(), { id: '00000000-0000-4000-8000-000000000002' });
    expectAccepted(
      'friendships',
      { ...validRow('friendships'), user_low: low, user_high: high },
      'ordered pair',
    );
    expectRejectedWith(
      'friendships',
      { ...validRow('friendships'), user_low: high, user_high: low },
      'SQLITE_CONSTRAINT_CHECK',
      'reversed pair',
    );
  });

  it('counts characters, not bytes, for text lengths', () => {
    const from = createUser(sqlite());
    const to = createUser(sqlite());
    const place = createPlace(sqlite());
    const host = createUser(sqlite());
    const mealId = createMeal(sqlite(), host);
    const cjk = '中';

    expectAccepted(
      'message_requests',
      {
        ...validRow('message_requests', { userId: from, otherUserId: to }),
        body: cjk.repeat(80),
      },
      'request body 80 characters',
    );
    expectRejectedWith(
      'message_requests',
      {
        ...validRow('message_requests', { userId: from, otherUserId: to }),
        body: cjk.repeat(81),
      },
      'SQLITE_CONSTRAINT_CHECK',
      'request body 81 characters',
    );

    expectAccepted(
      'visits',
      { ...validRow('visits', { userId: from, placeId: place }), comment: cjk.repeat(30) },
      'visit comment 30 characters',
    );
    expectRejectedWith(
      'visits',
      { ...validRow('visits', { userId: from, placeId: place }), comment: cjk.repeat(31) },
      'SQLITE_CONSTRAINT_CHECK',
      'visit comment 31 characters',
    );

    expectAccepted(
      'meal_guests',
      { ...validRow('meal_guests', { mealId }), nickname: cjk.repeat(12) },
      'guest nickname 12 characters',
    );
    expectRejectedWith(
      'meal_guests',
      { ...validRow('meal_guests', { mealId }), nickname: cjk.repeat(13) },
      'SQLITE_CONSTRAINT_CHECK',
      'guest nickname 13 characters',
    );
  });

  it('meal_members has exactly one member id and a matching member_key', () => {
    const user = createUser(sqlite());
    const host = createUser(sqlite());
    const mealId = createMeal(sqlite(), host);
    const guestId = randomUUID();
    insertRow(sqlite(), 'meal_guests', validRow('meal_guests', { mealId, guestId }));

    expectAccepted(
      'meal_members',
      validRow('meal_members', {
        mealId,
        userId: user,
        memberKey: `u:${user}`,
      }),
      'user member',
    );
    expectAccepted(
      'meal_members',
      {
        ...validRow('meal_members', { mealId, userId: user, guestId }),
        user_id: null,
        guest_id: guestId,
        member_key: `g:${guestId}`,
        role: 'member',
      },
      'guest member',
    );
    expectRejectedWith(
      'meal_members',
      {
        ...validRow('meal_members', { mealId, userId: user }),
        guest_id: guestId,
      },
      'SQLITE_CONSTRAINT_CHECK',
      'both user and guest',
    );
    expectRejectedWith(
      'meal_members',
      {
        ...validRow('meal_members', { mealId, userId: user }),
        user_id: null,
        member_key: `u:${user}`,
      },
      'SQLITE_CONSTRAINT_CHECK',
      'neither user nor guest',
    );
    expectRejectedWith(
      'meal_members',
      validRow('meal_members', { mealId, userId: user, memberKey: `g:${guestId}` }),
      'SQLITE_CONSTRAINT_CHECK',
      'user with guest-prefixed key',
    );
    expectRejectedWith(
      'meal_members',
      {
        ...validRow('meal_members', { mealId, userId: user, memberKey: `u:${user}` }),
        user_id: null,
        guest_id: guestId,
      },
      'SQLITE_CONSTRAINT_CHECK',
      'guest with user-prefixed key',
    );
  });
});
