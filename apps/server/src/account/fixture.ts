/**
 * Test fixture builder for the account registry (`rules.md` §22). It writes a
 * row for user A in every `USER_DATA_TABLES` table, mirrored rows for user B,
 * and A–B pair rows, with unique marker strings in A's personal fields.
 *
 * The tests assert that `REGISTRY_FIXTURES` covers the registry exactly.
 */
import type { DbHandle } from '../db';
import {
  createTownWithSpot,
  createUserWithProfile,
  insertRow,
  validRow,
} from '../db/test-fixtures';

export const FIXTURE_NOW = 1_800_000_000_000;

/** Distinct strings that must never survive A's deletion (messages excepted). */
export const MARKERS = {
  phone: '+886900111222',
  displayName: 'MKA使用者甲',
  handle: 'mka_user',
  lineId: 'mka_line_id',
  schoolEmail: 'mka-school@example.edu.tw',
  safetyName: 'MKA聯絡人',
  safetyPhone: '+886900333444',
  search: 'MKA搜尋字',
  messageRequestBody: 'MKA訊息請求內容',
  visitComment: 'MKA留言',
} as const;

export const OTHER_PHONE = '+886900222333';

export interface AccountFixture {
  a: string;
  b: string;
  townId: string;
  schoolId: string;
  spotId: string;
  placeA: string;
  placeB: string;
  mealA: string;
  mealB: string;
  conversationA: string;
  conversationB: string;
  itemA: string;
  itemB: string;
}

interface Ctx extends AccountFixture {
  h: DbHandle;
}

/** Inserts one owner's rows for a registry table. */
type Inserter = (ctx: Ctx, owner: 'a' | 'b') => void;

function ownerId(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.a : ctx.b;
}

function otherId(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.b : ctx.a;
}

function placeOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.placeA : ctx.placeB;
}

function mealOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.mealA : ctx.mealB;
}

function conversationOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.conversationA : ctx.conversationB;
}

function itemOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? ctx.itemA : ctx.itemB;
}

function intentOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? `intent-${ctx.a}` : `intent-${ctx.b}`;
}

function shareOf(ctx: Ctx, owner: 'a' | 'b'): string {
  return owner === 'a' ? `share-${ctx.a}` : `share-${ctx.b}`;
}

function marker(owner: 'a' | 'b', value: string, fallback: string | null): string | null {
  return owner === 'a' ? value : fallback;
}

/** Table → owner inserter. Insertion order is declaration order. */
export const REGISTRY_FIXTURES: Record<string, Inserter> = {
  // users and profiles already exist for both owners.
  users: () => undefined,
  mock_personas: (ctx, owner) => {
    insertRow(
      ctx.h.sqlite,
      'mock_personas',
      validRow('mock_personas', { userId: ownerId(ctx, owner) }),
    );
  },
  sessions: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'sessions', validRow('sessions', { userId: ownerId(ctx, owner) }));
  },
  identities: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'identities', {
      ...validRow('identities', { userId: ownerId(ctx, owner) }),
      provider: owner === 'a' ? 'line' : 'google',
    });
  },
  profiles: (ctx, owner) => {
    const id = ownerId(ctx, owner);
    ctx.h.sqlite
      .prepare(
        `UPDATE profiles
            SET display_name = ?, handle = ?, line_id = ?, gender = 'female',
                school_id = ?, school_verified_at = ?, town_id = ?,
                demo_location_on = 1, demo_lat = ?, demo_lng = ?, phone_searchable = 1
          WHERE user_id = ?`,
      )
      .run(
        marker(owner, MARKERS.displayName, '測試乙'),
        marker(owner, MARKERS.handle, 'test_b'),
        marker(owner, MARKERS.lineId, null),
        ctx.schoolId,
        FIXTURE_NOW,
        ctx.townId,
        // A stands exactly on the town spot; B elsewhere.
        owner === 'a' ? 24.956 : 25.0,
        owner === 'a' ? 121.24 : 121.5,
        id,
      );
  },
  profile_taste_tags: (ctx, owner) => {
    insertRow(
      ctx.h.sqlite,
      'profile_taste_tags',
      validRow('profile_taste_tags', { userId: ownerId(ctx, owner) }),
    );
  },
  school_verifications: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'school_verifications', {
      ...validRow('school_verifications', { userId: ownerId(ctx, owner) }),
      email: marker(owner, MARKERS.schoolEmail, 'other@example.edu.tw'),
    });
  },
  places: (ctx, owner) => {
    const placeId = placeOf(ctx, owner);
    insertRow(ctx.h.sqlite, 'places', {
      ...validRow('places', { placeId, townId: ctx.townId }),
      id: placeId,
      town_id: ctx.townId,
      created_by: ownerId(ctx, owner),
      name: owner === 'a' ? '店甲' : '店乙',
    });
  },
  meals: (ctx, owner) => {
    const mealId = mealOf(ctx, owner);
    insertRow(ctx.h.sqlite, 'meals', {
      ...validRow('meals', { mealId, userId: ownerId(ctx, owner), placeId: placeOf(ctx, owner) }),
      id: mealId,
      host_user_id: ownerId(ctx, owner),
      place_id: placeOf(ctx, owner),
      state: owner === 'a' ? 'choosing' : 'decided',
      decided_at: owner === 'a' ? null : FIXTURE_NOW,
    });
  },
  precise_shares: (ctx, owner) => {
    const shareId = shareOf(ctx, owner);
    insertRow(ctx.h.sqlite, 'precise_shares', {
      ...validRow('precise_shares', { shareId, userId: ownerId(ctx, owner) }),
      id: shareId,
      user_id: ownerId(ctx, owner),
    });
  },
  place_edits: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'place_edits', {
      ...validRow('place_edits', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      place_id: placeOf(ctx, owner),
      user_id: ownerId(ctx, owner),
    });
  },
  place_tag_votes: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'place_tag_votes', {
      ...validRow('place_tag_votes', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      place_id: placeOf(ctx, owner),
      user_id: ownerId(ctx, owner),
      tag_key: owner === 'a' ? 'solo_ok' : 'socket',
    });
  },
  place_photos: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'place_photos', {
      ...validRow('place_photos', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      place_id: placeOf(ctx, owner),
      user_id: ownerId(ctx, owner),
    });
  },
  place_reports: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'place_reports', {
      ...validRow('place_reports', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      place_id: placeOf(ctx, owner),
      user_id: ownerId(ctx, owner),
    });
  },
  favorites: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'favorites', {
      ...validRow('favorites', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      place_id: placeOf(ctx, owner),
      user_id: ownerId(ctx, owner),
    });
  },
  recent_searches: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'recent_searches', {
      ...validRow('recent_searches', { userId: ownerId(ctx, owner) }),
      user_id: ownerId(ctx, owner),
      query: marker(owner, MARKERS.search, 'B的搜尋'),
    });
  },
  visits: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'visits', {
      ...validRow('visits', { placeId: placeOf(ctx, owner), userId: ownerId(ctx, owner) }),
      user_id: ownerId(ctx, owner),
      place_id: placeOf(ctx, owner),
      visit_day: owner === 'a' ? '2026-01-01' : '2026-01-02',
      arrived_at: FIXTURE_NOW,
      pressed_at: FIXTURE_NOW,
      counted_at: FIXTURE_NOW,
      comment: marker(owner, MARKERS.visitComment, null),
      comment_at: owner === 'a' ? FIXTURE_NOW : null,
      comment_hidden: 0,
    });
  },
  friendships: (ctx, owner) => {
    if (owner === 'b') return; // the unordered pair row is already present
    const [low, high] = [ctx.a, ctx.b].sort();
    insertRow(ctx.h.sqlite, 'friendships', {
      ...validRow('friendships', { userId: ctx.a, otherUserId: ctx.b }),
      user_low: low ?? '',
      user_high: high ?? '',
    });
  },
  friend_requests: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'friend_requests', {
      ...validRow('friend_requests', {
        userId: ownerId(ctx, owner),
        otherUserId: otherId(ctx, owner),
      }),
      from_user_id: ownerId(ctx, owner),
      to_user_id: otherId(ctx, owner),
    });
  },
  blocks: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'blocks', {
      ...validRow('blocks', { userId: ownerId(ctx, owner), otherUserId: otherId(ctx, owner) }),
      blocker_id: ownerId(ctx, owner),
      blocked_id: otherId(ctx, owner),
    });
  },
  reports: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'reports', {
      ...validRow('reports', {
        userId: ownerId(ctx, owner),
        otherUserId: otherId(ctx, owner),
      }),
      reporter_id: ownerId(ctx, owner),
      target_id: otherId(ctx, owner),
      target_user_id: otherId(ctx, owner),
    });
  },
  intents: (ctx, owner) => {
    const intentId = intentOf(ctx, owner);
    insertRow(ctx.h.sqlite, 'intents', {
      ...validRow('intents', { intentId, userId: ownerId(ctx, owner) }),
      id: intentId,
      user_id: ownerId(ctx, owner),
    });
  },
  message_requests: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'message_requests', {
      ...validRow('message_requests', {
        userId: ownerId(ctx, owner),
        otherUserId: otherId(ctx, owner),
      }),
      from_user_id: ownerId(ctx, owner),
      to_user_id: otherId(ctx, owner),
      body: marker(owner, MARKERS.messageRequestBody, 'B的請求'),
    });
  },
  messages: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'messages', {
      ...validRow('messages', {
        conversationId: conversationOf(ctx, owner),
        userId: ownerId(ctx, owner),
      }),
      conversation_id: conversationOf(ctx, owner),
      sender_key: `u:${ownerId(ctx, owner)}`,
      body: owner === 'a' ? 'A 的訊息' : 'B 的訊息',
    });
  },
  conversation_members: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'conversation_members', {
      ...validRow('conversation_members', {
        conversationId: conversationOf(ctx, owner),
        userId: ownerId(ctx, owner),
      }),
      conversation_id: conversationOf(ctx, owner),
      member_key: `u:${ownerId(ctx, owner)}`,
    });
  },
  meal_members: (ctx, owner) => {
    // Host row plus a membership in the other owner's live meal.
    insertRow(ctx.h.sqlite, 'meal_members', {
      ...validRow('meal_members', { mealId: mealOf(ctx, owner), userId: ownerId(ctx, owner) }),
      meal_id: mealOf(ctx, owner),
      member_key: `u:${ownerId(ctx, owner)}`,
      user_id: ownerId(ctx, owner),
      role: 'host',
      status: 'joined',
    });
    insertRow(ctx.h.sqlite, 'meal_members', {
      ...validRow('meal_members', {
        mealId: mealOf(ctx, owner === 'a' ? 'b' : 'a'),
        userId: ownerId(ctx, owner),
      }),
      meal_id: mealOf(ctx, owner === 'a' ? 'b' : 'a'),
      member_key: `u:${ownerId(ctx, owner)}`,
      user_id: ownerId(ctx, owner),
      role: 'member',
      status: 'joined',
    });
  },
  meal_swipes: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'meal_swipes', {
      ...validRow('meal_swipes', {
        mealId: mealOf(ctx, owner),
        placeId: placeOf(ctx, owner),
        userId: ownerId(ctx, owner),
        memberKey: `u:${ownerId(ctx, owner)}`,
      }),
      meal_id: mealOf(ctx, owner),
      member_key: `u:${ownerId(ctx, owner)}`,
      place_id: placeOf(ctx, owner),
    });
  },
  meal_invites: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'meal_invites', {
      ...validRow('meal_invites', {
        mealId: mealOf(ctx, owner),
        userId: ownerId(ctx, owner),
        otherUserId: otherId(ctx, owner),
      }),
      meal_id: mealOf(ctx, owner),
      from_user_id: ownerId(ctx, owner),
      to_user_id: otherId(ctx, owner),
    });
  },
  meal_links: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'meal_links', {
      ...validRow('meal_links', { mealId: mealOf(ctx, owner), userId: ownerId(ctx, owner) }),
      meal_id: mealOf(ctx, owner),
      created_by: ownerId(ctx, owner),
    });
  },
  ledger: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'ledger', validRow('ledger', { userId: ownerId(ctx, owner) }));
  },
  checkins: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'checkins', {
      ...validRow('checkins', { userId: ownerId(ctx, owner) }),
      user_id: ownerId(ctx, owner),
    });
  },
  user_items: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'user_items', {
      ...validRow('user_items', { userId: ownerId(ctx, owner), itemId: itemOf(ctx, owner) }),
      user_id: ownerId(ctx, owner),
      item_id: itemOf(ctx, owner),
    });
  },
  precise_share_targets: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'precise_share_targets', {
      ...validRow('precise_share_targets', { shareId: shareOf(ctx, owner) }),
      share_id: shareOf(ctx, owner),
      friend_id: otherId(ctx, owner),
    });
  },
  safety_contacts: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'safety_contacts', {
      ...validRow('safety_contacts', { userId: ownerId(ctx, owner) }),
      user_id: ownerId(ctx, owner),
      name: marker(owner, MARKERS.safetyName, 'B的聯絡人'),
      phone_e164: marker(owner, MARKERS.safetyPhone, '+886900444555'),
    });
  },
  notifications: (ctx, owner) => {
    insertRow(
      ctx.h.sqlite,
      'notifications',
      validRow('notifications', { userId: ownerId(ctx, owner) }),
    );
  },
  push_subscriptions: (ctx, owner) => {
    insertRow(
      ctx.h.sqlite,
      'push_subscriptions',
      validRow('push_subscriptions', { userId: ownerId(ctx, owner) }),
    );
  },
  audit_log: (ctx, owner) => {
    insertRow(ctx.h.sqlite, 'audit_log', {
      ...validRow('audit_log', { userId: ownerId(ctx, owner) }),
      actor_id: ownerId(ctx, owner),
    });
  },
};

/** Builds the fixture and returns the ids the tests need. */
export function buildAccountFixture(h: DbHandle): AccountFixture {
  const a = createUserWithProfile(h.sqlite, {
    id: `user-a-${FIXTURE_NOW}`,
    phone_e164: MARKERS.phone,
  });
  const b = createUserWithProfile(h.sqlite, {
    id: `user-b-${FIXTURE_NOW}`,
    phone_e164: OTHER_PHONE,
  });
  const { townId, spotId } = createTownWithSpot(h.sqlite);
  const schoolId = `school-${FIXTURE_NOW}`;
  insertRow(h.sqlite, 'schools', { ...validRow('schools', { schoolId }), id: schoolId });
  const itemA = `hat:item-a`;
  const itemB = `hat:item-b`;
  insertRow(h.sqlite, 'items', { ...validRow('items', { itemId: itemA }), id: itemA });
  insertRow(h.sqlite, 'items', { ...validRow('items', { itemId: itemB }), id: itemB });

  const conversationA = `conv-a-${FIXTURE_NOW}`;
  const conversationB = `conv-b-${FIXTURE_NOW}`;
  for (const conversationId of [conversationA, conversationB]) {
    insertRow(h.sqlite, 'conversations', {
      ...validRow('conversations', { conversationId }),
      id: conversationId,
      kind: 'dm',
      meal_id: null,
      dm_key: null,
    });
  }

  const fixture: AccountFixture = {
    a,
    b,
    townId,
    schoolId,
    spotId,
    placeA: `place-a-${FIXTURE_NOW}`,
    placeB: `place-b-${FIXTURE_NOW}`,
    mealA: `meal-a-${FIXTURE_NOW}`,
    mealB: `meal-b-${FIXTURE_NOW}`,
    conversationA,
    conversationB,
    itemA,
    itemB,
  };
  const ctx: Ctx = { ...fixture, h };

  for (const insert of Object.values(REGISTRY_FIXTURES)) {
    insert(ctx, 'a');
    insert(ctx, 'b');
  }

  // Phone-keyed OTP rows: A's must disappear with the account, B's must stay.
  insertRow(h.sqlite, 'otp_codes', {
    ...validRow('otp_codes'),
    phone_e164: MARKERS.phone,
  });
  insertRow(h.sqlite, 'otp_codes', {
    ...validRow('otp_codes'),
    phone_e164: OTHER_PHONE,
  });

  return fixture;
}
