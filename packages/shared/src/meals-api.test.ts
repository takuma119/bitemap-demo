import { describe, expect, it } from 'vitest';

import { cuisineKey } from './schemas';
import {
  guestJoinInputSchema,
  mealApproveJoinInputSchema,
  mealClaimArrivalOutputSchema,
  mealCreateInputSchema,
  mealCreateInviteLinkOutputSchema,
  mealDeckCardSchema,
  mealDeckOutputSchema,
  mealInviteInputSchema,
  mealJoinableInputSchema,
  mealListMineInputSchema,
  mealSetEtaInputSchema,
  mealSwipeInputSchema,
  mealTableOutputSchema,
  mealUpdateInputSchema,
  mealViewSchema,
} from './meals-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';
const OTHER_ID = '01901234-5678-7abc-8def-0123456789ac';
const REF = 'abcdefghijklmnop';
const NOW = 1_800_000_000_000;

const MEET = { lat: 24.957228, lng: 121.240428, label: '校門口' };

const VALID_CREATE = {
  meetAt: NOW + 3_600_000,
  meet: MEET,
  mode: 'swipe' as const,
  foodKeys: ['ramen', 'curry'],
  budgetMax: 200,
  inviteUserIds: [ID, OTHER_ID],
  openToNearby: true,
  approvalRequired: false,
  womenOnly: false,
  sameSchoolOnly: false,
  capacity: 5,
};

const MEMBER = {
  ref: REF,
  kind: 'user' as const,
  userId: ID,
  name: '阿哲',
  species: 'pig' as const,
  colour: 'orig' as const,
  hat: null,
  acc: null,
  role: 'host' as const,
  me: true,
  swiped: 2,
  done: false,
  etaMin: null,
  etaAt: null,
  arrivedAt: null,
};

const REQUEST = {
  ref: 'ponmlkjihgfedcba',
  alias: '小美',
  species: 'taro' as const,
  colour: 'taro' as const,
  hat: null,
  acc: null,
  titleKey: 'newbie',
  requestedAt: NOW,
};

const VIEW = {
  id: ID,
  version: 3,
  serverNow: NOW,
  title: '午餐四人組',
  state: 'choosing' as const,
  mode: 'swipe' as const,
  meetAt: NOW + 3_600_000,
  meet: { ...MEET, spotId: OTHER_ID },
  foodKeys: ['ramen'],
  budgetMax: 200,
  openToNearby: true,
  approvalRequired: false,
  womenOnly: false,
  sameSchoolOnly: false,
  capacity: 5,
  me: { ref: REF, role: 'host' as const, isGuest: false },
  members: [MEMBER],
  requests: [REQUEST],
  pendingInviteCount: 1,
  deck: { round: 1, opened: true, size: 6, doneCount: 2, joinedCount: 3, filtersLocked: false },
  tally: [{ placeId: ID, likes: 2, likerRefs: [REF] }],
  decision: null,
  place: null,
  conversationId: OTHER_ID,
  canDecideNow: true,
};

const CARD = {
  placeId: ID,
  position: 0,
  name: '拉麵職人',
  category: 'ramen' as const,
  address: '中壢區某某路 1 號',
  lat: MEET.lat,
  lng: MEET.lng,
  walkMin: 3,
  priceMin: 120,
  priceMax: 200,
  openAtMeet: true,
  closesAtMeet: '21:00',
  why: '步行 3 分',
  rating: 4.3,
  ratingCount: 88,
  friendSignal: { kind: 'visited' as const, name: '小美' },
};

describe('meals api schemas', () => {
  it('round-trips the full meal view', () => {
    expect(mealViewSchema.parse(VIEW)).toEqual(VIEW);
  });

  it('accepts a valid create input, spot or free point', () => {
    expect(mealCreateInputSchema.parse(VALID_CREATE)).toMatchObject(VALID_CREATE);
    expect(
      mealCreateInputSchema.parse({ ...VALID_CREATE, meet: { spotId: OTHER_ID } }),
    ).toMatchObject({ meet: { spotId: OTHER_ID } });
  });

  it('bounds the create input', () => {
    for (const capacity of [1, 11]) {
      expect(mealCreateInputSchema.safeParse({ ...VALID_CREATE, capacity }).success).toBe(false);
    }
    for (const capacity of [2, 10]) {
      expect(mealCreateInputSchema.safeParse({ ...VALID_CREATE, capacity }).success).toBe(true);
    }
    // 9 cuisines + 'any' = 10 unique keys, more than the cuisine count.
    const foodKeys = [
      'breakfast',
      'bento',
      'noodles',
      'snack',
      'dessert',
      'ramen',
      'curry',
      'coffee',
      'drink',
      'any',
    ] as const;
    expect(mealCreateInputSchema.safeParse({ ...VALID_CREATE, foodKeys }).success).toBe(false);
    expect(
      mealCreateInputSchema.safeParse({ ...VALID_CREATE, foodKeys: ['ramen', 'ramen'] }).success,
    ).toBe(false);
    expect(
      mealCreateInputSchema.safeParse({
        ...VALID_CREATE,
        inviteUserIds: Array.from({ length: 10 }, () => ID),
      }).success,
    ).toBe(false);
    expect(
      mealCreateInputSchema.safeParse({ ...VALID_CREATE, meet: { ...MEET, label: '' } }).success,
    ).toBe(false);
  });

  it('bounds invites, updates and ETAs', () => {
    expect(mealInviteInputSchema.safeParse({ id: ID, userIds: [OTHER_ID] }).success).toBe(true);
    expect(
      mealInviteInputSchema.safeParse({
        id: ID,
        userIds: Array.from({ length: 10 }, () => OTHER_ID),
      }).success,
    ).toBe(false);
    expect(mealInviteInputSchema.safeParse({ id: ID, userIds: [] }).success).toBe(false);

    expect(mealUpdateInputSchema.safeParse({ id: ID, title: '午餐'.repeat(10) }).success).toBe(
      true,
    );
    expect(mealUpdateInputSchema.safeParse({ id: ID, title: '午'.repeat(21) }).success).toBe(false);

    expect(mealSetEtaInputSchema.safeParse({ id: ID, minutes: 180 }).success).toBe(true);
    expect(mealSetEtaInputSchema.safeParse({ id: ID, minutes: 181 }).success).toBe(false);
    expect(mealSetEtaInputSchema.safeParse({ id: ID, minutes: -1 }).success).toBe(false);
    expect(mealSetEtaInputSchema.safeParse({ id: ID, minutes: null }).success).toBe(true);
  });

  it('bounds a guest nickname after trimming', () => {
    expect(guestJoinInputSchema.safeParse({ token: 'abc' }).success).toBe(true);
    expect(guestJoinInputSchema.safeParse({ token: 'abc', nickname: '小訪' }).success).toBe(true);
    expect(
      guestJoinInputSchema.safeParse({ token: 'abc', nickname: '一二三四五六七八九十甲乙' })
        .success,
    ).toBe(true);
    expect(guestJoinInputSchema.safeParse({ token: 'abc', nickname: '' }).success).toBe(false);
    expect(guestJoinInputSchema.safeParse({ token: 'abc', nickname: '   ' }).success).toBe(false);
    expect(
      guestJoinInputSchema.safeParse({ token: 'abc', nickname: '一二三四五六七八九十甲乙丙' })
        .success,
    ).toBe(false);
  });

  it('bounds the remaining inputs', () => {
    expect(mealJoinableInputSchema.safeParse({ lat: 91, lng: 121 }).success).toBe(false);
    expect(mealJoinableInputSchema.safeParse({ lat: 24.9, lng: 121 }).success).toBe(true);

    expect(mealListMineInputSchema.safeParse({}).success).toBe(true);
    expect(mealListMineInputSchema.safeParse({ limit: 51 }).success).toBe(false);

    expect(mealApproveJoinInputSchema.safeParse({ id: ID, ref: REF, approve: true }).success).toBe(
      true,
    );
    expect(
      mealApproveJoinInputSchema.safeParse({ id: ID, ref: 'too-short', approve: true }).success,
    ).toBe(false);

    expect(mealSwipeInputSchema.safeParse({ id: ID, placeId: OTHER_ID, liked: true }).success).toBe(
      true,
    );
    expect(
      mealSwipeInputSchema.safeParse({ id: ID, placeId: OTHER_ID, liked: 'yes' }).success,
    ).toBe(false);
  });

  it('bounds a deck card position and validates the deck page', () => {
    expect(mealDeckCardSchema.parse(CARD)).toEqual(CARD);
    expect(mealDeckCardSchema.safeParse({ ...CARD, position: 6 }).success).toBe(false);
    expect(mealDeckCardSchema.safeParse({ ...CARD, category: 'pizza' }).success).toBe(false);
    const deck = {
      round: 1,
      fewMatches: false,
      serverNow: NOW,
      cards: [CARD],
      mySwipes: [{ placeId: ID, liked: true }],
    };
    expect(mealDeckOutputSchema.parse(deck)).toEqual(deck);
  });

  it('round-trips the table view and the arrival union', () => {
    const table = {
      id: ID,
      state: 'choosing' as const,
      mode: 'swipe' as const,
      meetAt: NOW + 3_600_000,
      meetLabel: '校門口',
      placeName: null,
      joinedCount: 2,
      capacity: 5,
      rules: { approvalRequired: false, womenOnly: false, sameSchoolOnly: false },
      host: {
        name: '阿哲',
        isFriend: false,
        species: 'pig' as const,
        colour: 'orig' as const,
        hat: null,
        acc: null,
        titleKey: 'newbie',
        tasteTags: ['ramen'],
        sameSchool: false,
        reliability: { arrived: 3, total: 4 },
      },
      seats: [{ species: 'pig' as const, colour: 'orig' as const }],
      myStatus: 'none' as const,
      eligibility: { ok: false as const, reason: 'full' as const },
      ackNeeded: true,
    };
    expect(mealTableOutputSchema.parse(table)).toEqual(table);
    expect(
      mealTableOutputSchema.safeParse({ ...table, eligibility: { ok: false, reason: 'tall' } })
        .success,
    ).toBe(false);

    expect(mealClaimArrivalOutputSchema.parse({ accepted: true, arrivedAt: NOW })).toEqual({
      accepted: true,
      arrivedAt: NOW,
    });
    expect(mealClaimArrivalOutputSchema.parse({ accepted: false, reason: 'too_far' })).toEqual({
      accepted: false,
      reason: 'too_far',
    });
    expect(
      mealClaimArrivalOutputSchema.safeParse({ accepted: false, reason: 'late' }).success,
    ).toBe(false);
  });

  it('validates the invite link path and the cuisine catalog', () => {
    expect(
      mealCreateInviteLinkOutputSchema.parse({ token: 'abc', path: '/j/abc', expiresAt: NOW }),
    ).toEqual({ token: 'abc', path: '/j/abc', expiresAt: NOW });
    expect(
      mealCreateInviteLinkOutputSchema.safeParse({ token: 'abc', path: '/x/abc', expiresAt: NOW })
        .success,
    ).toBe(false);
    expect(cuisineKey.parse('ramen')).toBe('ramen');
  });
});
