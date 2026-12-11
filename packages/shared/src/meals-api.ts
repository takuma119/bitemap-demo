/**
 * Wire contracts for the `meals` and `guest` routers (`rules.md` §8,
 * `data-and-api.md` §2 `meals`/`guest`): creation, the meal view, lists, open
 * tables, invites, the deck and swipes, ETAs/arrivals and guest links.
 */
import { z } from 'zod';

import { CUISINE_KEYS } from './catalogs';
import {
  DECK_SIZE,
  GUEST_NICKNAME_MAX,
  MEAL_ETA_MAX_MIN,
  MEAL_INVITE_MAX,
  MEAL_MAX_CAPACITY,
  MEAL_MIN_CAPACITY,
  MEAL_REF_CHARS,
} from './constants';
import { acc, colour, cuisineKey, foodKey, hat, hhmm, id, latLng, species } from './schemas';

/** TRPCError.message values the `meals`/`guest` procedures throw. */
export const MEAL_ERRORS = {
  MEAL_NOT_FOUND: '找不到這個飯局',
  MEAL_HOST_ONLY: '只有主揪可以這樣做',
  MEAL_STATE: '飯局現在的狀態不能這樣做',
  MEAL_FULL: '這個飯局已經滿了',
  MEAL_ALREADY_MEMBER: '你已經在這個飯局裡了',
  MEAL_MEET_AT: '請選 15 分鐘後到明天 23:55 之間的時間',
  MEAL_PLACE_REQUIRED: '請選擇餐廳，或改成一起選店',
  MEAL_FILTERS_LOCKED: '已經開始選店，不能改條件',
  MEAL_REDEAL_CAP: '已經換過太多次了',
  MEAL_NOT_CANDIDATE: '這家店不在這次的名單裡',
  MEAL_RULES_ACK: '請先看完見面之前',
  MEAL_INELIGIBLE: '這個飯局你不能加入',
  MEAL_OPTION_NOT_ALLOWED: '這個選項你不能用',
  MEAL_REQUEST_DECLINED: '這個請求已經被拒絕',
  MEAL_INVITE_GONE: '這個邀請已經不在了',
  GUEST_LINK_INVALID: '這個連結已經失效',
  GUEST_NICKNAME: '請輸入 1 到 12 個字的暱稱',
} as const;

export type MealError = (typeof MEAL_ERRORS)[keyof typeof MEAL_ERRORS];

export const mealState = z.enum(['choosing', 'decided', 'done', 'expired', 'cancelled']);
export const mealMode = z.enum(['swipe', 'fixed']);
export const mealMemberRole = z.enum(['host', 'member']);
export const mealDecisionKind = z.enum([
  'unanimous',
  'most',
  'roulette',
  'host',
  'fixed',
  'fallback',
]);

/** The opaque per-meal member handle (§5): 16 base64url characters. */
export const mealRef = z
  .string()
  .regex(new RegExp(`^[A-Za-z0-9_-]{${MEAL_REF_CHARS}}$`), 'expected a meal member ref');

/** Food filters: unique, at most one per cuisine. */
export const mealFoodKeys = z
  .array(foodKey)
  .max(CUISINE_KEYS.length)
  .refine((keys) => new Set(keys).size === keys.length, 'duplicate food key');

/** Invite targets: unique user ids. */
export const mealInviteUserIds = z
  .array(id)
  .max(MEAL_INVITE_MAX)
  .refine((ids) => new Set(ids).size === ids.length, 'duplicate user id');

// ---------------------------------------------------------------------------
// meals.create
// ---------------------------------------------------------------------------

/** A meeting point: a known town spot, or a free point with a label. */
export const mealMeetInput = z.union([
  z.object({ spotId: id }).strict(),
  z
    .object({
      lat: latLng.shape.lat,
      lng: latLng.shape.lng,
      label: z.string().trim().min(1).max(30),
    })
    .strict(),
]);

export type MealMeetInput = z.infer<typeof mealMeetInput>;

export const mealCreateInputSchema = z.object({
  meetAt: z.number().int(),
  meet: mealMeetInput,
  mode: mealMode,
  placeId: id.optional(),
  candidatePlaceIds: z
    .array(id)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  foodKeys: mealFoodKeys,
  budgetMax: z.number().int().nullable().optional(),
  inviteUserIds: mealInviteUserIds,
  openToNearby: z.boolean(),
  approvalRequired: z.boolean(),
  womenOnly: z.boolean(),
  sameSchoolOnly: z.boolean(),
  capacity: z.number().int().min(MEAL_MIN_CAPACITY).max(MEAL_MAX_CAPACITY).optional(),
});

export type MealCreateInput = z.infer<typeof mealCreateInputSchema>;

export const mealCreateOutputSchema = z.object({
  id,
  invited: z.array(id),
  skipped: z.array(id),
});

export type MealCreateOutput = z.infer<typeof mealCreateOutputSchema>;

// ---------------------------------------------------------------------------
// meals.get
// ---------------------------------------------------------------------------

export const mealGetInputSchema = z.object({ id });

export type MealGetInput = z.infer<typeof mealGetInputSchema>;

export const mealMemberViewSchema = z.object({
  ref: mealRef,
  kind: z.enum(['user', 'guest']),
  /** Only me or a friend of the viewer; null otherwise. */
  userId: id.nullable(),
  name: z.string(),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  role: mealMemberRole,
  me: z.boolean(),
  swiped: z.number().int().min(0).max(DECK_SIZE),
  done: z.boolean(),
  etaMin: z.number().int().nullable(),
  etaAt: z.number().int().nullable(),
  arrivedAt: z.number().int().nullable(),
});

export type MealMemberView = z.infer<typeof mealMemberViewSchema>;

/** A pending join request as the host sees it: alias only, never an identity. */
export const mealRequestViewSchema = z.object({
  ref: mealRef,
  alias: z.string().min(1),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  titleKey: z.string().min(1),
  requestedAt: z.number().int(),
});

export type MealRequestView = z.infer<typeof mealRequestViewSchema>;

export const mealDecisionSchema = z.object({
  kind: mealDecisionKind,
  placeId: id,
  decidedAt: z.number().int(),
  spinStartAt: z.number().int().nullable(),
  roulette: z
    .object({
      /** The tied place ids in strip order. */
      tied: z.array(id),
      winnerId: id,
    })
    .nullable(),
});

export type MealDecision = z.infer<typeof mealDecisionSchema>;

export const mealPlaceViewSchema = z.object({
  id,
  name: z.string(),
  category: cuisineKey,
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  address: z.string().nullable(),
  priceMin: z.number().int().nullable(),
  priceMax: z.number().int().nullable(),
  walkMinFromMeet: z.number().int().min(0),
  closesAt: hhmm.nullable(),
});

export type MealPlaceView = z.infer<typeof mealPlaceViewSchema>;

export const mealDeckProgressSchema = z.object({
  round: z.number().int().min(1),
  opened: z.boolean(),
  size: z.number().int().min(0),
  doneCount: z.number().int().min(0),
  joinedCount: z.number().int().min(0),
  filtersLocked: z.boolean(),
});

export type MealDeckProgress = z.infer<typeof mealDeckProgressSchema>;

/** The full meal state (`meals.get`). */
export const mealViewSchema = z.object({
  id,
  version: z.number().int(),
  serverNow: z.number().int(),
  title: z.string(),
  state: mealState,
  mode: mealMode,
  meetAt: z.number().int(),
  meet: z.object({
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
    label: z.string(),
    spotId: id.nullable(),
  }),
  foodKeys: z.array(foodKey),
  budgetMax: z.number().int().nullable(),
  openToNearby: z.boolean(),
  approvalRequired: z.boolean(),
  womenOnly: z.boolean(),
  sameSchoolOnly: z.boolean(),
  capacity: z.number().int(),
  me: z.object({ ref: mealRef, role: mealMemberRole, isGuest: z.boolean() }),
  /** Joined only, host first, then `joined_at`, then ref. */
  members: z.array(mealMemberViewSchema),
  options: z.array(
    z.object({
      placeId: id,
      position: z.number().int().min(0),
      score: z.number(),
      votes: z.number().int().min(0),
      voterRefs: z.array(mealRef),
      myVote: z.boolean(),
    }),
  ),
  /** Pending join requests; empty unless I am the host. */
  requests: z.array(mealRequestViewSchema),
  pendingInviteCount: z.number().int().min(0),
  deck: mealDeckProgressSchema,
  /** Live vote totals, visible to joined members during choosing. */
  tally: z
    .array(
      z.object({
        placeId: id,
        likes: z.number().int().min(0),
        likerRefs: z.array(mealRef),
      }),
    )
    .nullable(),
  decision: mealDecisionSchema.nullable(),
  place: mealPlaceViewSchema.nullable(),
  conversationId: id,
  canDecideNow: z.boolean(),
});

export type MealView = z.infer<typeof mealViewSchema>;

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const mealListMineInputSchema = z.object({
  scope: z.enum(['active', 'history']).default('active'),
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export type MealListMineInput = z.infer<typeof mealListMineInputSchema>;

export const mealVoteInputSchema = z.object({ id, placeId: id, liked: z.boolean() });
export type MealVoteInput = z.infer<typeof mealVoteInputSchema>;
export const mealVoteOutputSchema = z.object({ liked: z.boolean(), version: z.number().int() });
export const mealAddOptionInputSchema = z.object({ id, placeId: id });
export const mealAddOptionOutputSchema = z.object({
  added: z.boolean(),
  version: z.number().int(),
});

export const mealListItemSchema = z.object({
  id,
  title: z.string(),
  state: mealState,
  mode: mealMode,
  meetAt: z.number().int(),
  meetLabel: z.string(),
  placeName: z.string().nullable(),
  joinedCount: z.number().int().min(0),
  capacity: z.number().int(),
  myRole: mealMemberRole,
  myArrivedAt: z.number().int().nullable(),
  conversationId: id,
  unread: z.number().int().min(0),
  lastMessage: z
    .object({
      body: z.string(),
      senderName: z.string().nullable(),
      at: z.number().int(),
    })
    .nullable(),
  lastActivityAt: z.number().int(),
  isMock: z.boolean(),
  openToNearby: z.boolean().optional(),
});

export type MealListItem = z.infer<typeof mealListItemSchema>;

export const mealListMineOutputSchema = z.object({
  items: z.array(mealListItemSchema),
  nextCursor: z.string().nullable(),
});

export type MealListMineOutput = z.infer<typeof mealListMineOutputSchema>;

export const mealInvitesForMeInputSchema = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export type MealInvitesForMeInput = z.infer<typeof mealInvitesForMeInputSchema>;

export const mealInviteItemSchema = z.object({
  inviteId: id,
  mealId: id,
  from: z.object({
    userId: id,
    name: z.string(),
    species,
    colour,
    hat: hat.nullable(),
    acc: acc.nullable(),
  }),
  meetAt: z.number().int(),
  meetLabel: z.string(),
  placeName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.number().int(),
  hoursLeft: z.number().int().min(0),
});

export type MealInviteItem = z.infer<typeof mealInviteItemSchema>;

export const mealInvitesForMeOutputSchema = z.object({
  items: z.array(mealInviteItemSchema),
  nextCursor: z.string().nullable(),
});

export type MealInvitesForMeOutput = z.infer<typeof mealInvitesForMeOutputSchema>;

// ---------------------------------------------------------------------------
// Open tables
// ---------------------------------------------------------------------------

export const mealJoinableInputSchema = z.object({
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
});

export type MealJoinableInput = z.infer<typeof mealJoinableInputSchema>;

export const mealTableHostSchema = z.object({
  name: z.string(),
  isFriend: z.boolean(),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
});

export type MealTableHost = z.infer<typeof mealTableHostSchema>;

export const mealTableSummarySchema = z.object({
  id,
  title: z.string(),
  meetAt: z.number().int(),
  meetLabel: z.string(),
  placeName: z.string().nullable(),
  joinedCount: z.number().int().min(0),
  capacity: z.number().int(),
  approvalRequired: z.boolean(),
  womenOnly: z.boolean(),
  sameSchoolOnly: z.boolean(),
  distanceM: z.number().int().min(0),
  host: mealTableHostSchema,
  myStatus: z.enum(['none', 'requested']),
  placeId: id.nullable().optional(),
  candidatePlaceIds: z.array(id).optional(),
  cuisines: z.array(cuisineKey).optional(),
  seats: z
    .array(
      z.object({
        species,
        colour,
        hat: z.string().nullable().optional(),
        acc: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

export type MealTableSummary = z.infer<typeof mealTableSummarySchema>;

export const mealFriendIntentSchema = z.object({
  userId: id,
  name: z.string(),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  foodKey,
  untilAt: z.number().int(),
});

export type MealFriendIntent = z.infer<typeof mealFriendIntentSchema>;

export const mealJoinableOutputSchema = z.object({
  tables: z.array(mealTableSummarySchema),
  friendIntents: z.array(mealFriendIntentSchema),
});

export type MealJoinableOutput = z.infer<typeof mealJoinableOutputSchema>;

// ---------------------------------------------------------------------------
// meals.table
// ---------------------------------------------------------------------------

export const mealTableInputSchema = z.object({ id });

export type MealTableInput = z.infer<typeof mealTableInputSchema>;

export const mealTableEligibilitySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['full', 'women_only', 'same_school', 'state']),
  }),
]);

export type MealTableEligibility = z.infer<typeof mealTableEligibilitySchema>;

export const mealTableOutputSchema = z.object({
  id,
  state: mealState,
  mode: mealMode,
  meetAt: z.number().int(),
  meetLabel: z.string(),
  placeName: z.string().nullable(),
  joinedCount: z.number().int().min(0),
  capacity: z.number().int(),
  rules: z.object({
    approvalRequired: z.boolean(),
    womenOnly: z.boolean(),
    sameSchoolOnly: z.boolean(),
  }),
  host: z.object({
    name: z.string(),
    isFriend: z.boolean(),
    species,
    colour,
    hat: hat.nullable(),
    acc: acc.nullable(),
    titleKey: z.string(),
    tasteTags: z.array(z.string()),
    sameSchool: z.boolean(),
    reliability: z
      .object({ arrived: z.number().int().min(0), total: z.number().int().min(0) })
      .nullable(),
  }),
  seats: z.array(z.object({ species, colour })),
  myStatus: z.enum(['none', 'requested', 'joined', 'declined']),
  eligibility: mealTableEligibilitySchema,
  ackNeeded: z.boolean(),
});

export type MealTableOutput = z.infer<typeof mealTableOutputSchema>;

// ---------------------------------------------------------------------------
// Mutations: update, invites, join, leave, cancel
// ---------------------------------------------------------------------------

export const mealUpdateInputSchema = z.object({
  id,
  title: z.string().trim().min(1).max(20).optional(),
  foodKeys: mealFoodKeys.optional(),
  budgetMax: z.number().int().nullable().optional(),
});

export type MealUpdateInput = z.infer<typeof mealUpdateInputSchema>;

export const mealUpdateOutputSchema = z.object({ version: z.number().int() });

export type MealUpdateOutput = z.infer<typeof mealUpdateOutputSchema>;

export const mealInviteInputSchema = z.object({
  id,
  userIds: z
    .array(id)
    .min(1)
    .max(MEAL_INVITE_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate user id'),
});

export type MealInviteInput = z.infer<typeof mealInviteInputSchema>;

export const mealInviteOutputSchema = z.object({
  invited: z.array(id),
  skipped: z.array(id),
});

export type MealInviteOutput = z.infer<typeof mealInviteOutputSchema>;

export const mealCreateInviteLinkInputSchema = z.object({ id });

export type MealCreateInviteLinkInput = z.infer<typeof mealCreateInviteLinkInputSchema>;

export const mealCreateInviteLinkOutputSchema = z.object({
  token: z.string().min(1),
  path: z.string().regex(/^\/j\/[A-Za-z0-9_-]+$/, 'expected /j/<token>'),
  expiresAt: z.number().int(),
});

export type MealCreateInviteLinkOutput = z.infer<typeof mealCreateInviteLinkOutputSchema>;

export const mealRespondInviteInputSchema = z.object({
  inviteId: id,
  action: z.enum(['accept', 'decline']),
});

export type MealRespondInviteInput = z.infer<typeof mealRespondInviteInputSchema>;

export const mealRespondInviteOutputSchema = z.object({
  mealId: id,
  status: z.enum(['joined', 'declined']),
});

export type MealRespondInviteOutput = z.infer<typeof mealRespondInviteOutputSchema>;

export const mealRequestJoinInputSchema = z.object({ id });

export type MealRequestJoinInput = z.infer<typeof mealRequestJoinInputSchema>;

export const mealRequestJoinOutputSchema = z.object({
  status: z.enum(['requested', 'joined']),
});

export type MealRequestJoinOutput = z.infer<typeof mealRequestJoinOutputSchema>;

export const mealApproveJoinInputSchema = z.object({
  id,
  ref: mealRef,
  approve: z.boolean(),
});

export type MealApproveJoinInput = z.infer<typeof mealApproveJoinInputSchema>;

export const mealApproveJoinOutputSchema = z.object({
  status: z.enum(['joined', 'declined']),
});

export type MealApproveJoinOutput = z.infer<typeof mealApproveJoinOutputSchema>;

/** `meals.ackTableRules` takes no input; `{}` and an absent body both pass. */
export const mealAckTableRulesInputSchema = z.object({}).optional();

export type MealAckTableRulesInput = z.infer<typeof mealAckTableRulesInputSchema>;

export const mealAckTableRulesOutputSchema = z.object({ ackAt: z.number().int() });

export type MealAckTableRulesOutput = z.infer<typeof mealAckTableRulesOutputSchema>;

export const mealLeaveInputSchema = z.object({ id });

export type MealLeaveInput = z.infer<typeof mealLeaveInputSchema>;

export const mealLeaveOutputSchema = z.object({ ok: z.literal(true) });

export type MealLeaveOutput = z.infer<typeof mealLeaveOutputSchema>;

export const mealCancelInputSchema = z.object({ id });

export type MealCancelInput = z.infer<typeof mealCancelInputSchema>;

export const mealCancelOutputSchema = z.object({ ok: z.literal(true) });

export type MealCancelOutput = z.infer<typeof mealCancelOutputSchema>;

// ---------------------------------------------------------------------------
// Deck and decisions
// ---------------------------------------------------------------------------

export const mealDeckInputSchema = z.object({ id });

export type MealDeckInput = z.infer<typeof mealDeckInputSchema>;

export const mealDeckCardSchema = z.object({
  placeId: id,
  position: z
    .number()
    .int()
    .min(0)
    .max(DECK_SIZE - 1),
  name: z.string(),
  category: cuisineKey,
  address: z.string().nullable(),
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  walkMin: z.number().int().min(0),
  priceMin: z.number().int().nullable(),
  priceMax: z.number().int().nullable(),
  openAtMeet: z.boolean().nullable(),
  closesAtMeet: hhmm.nullable(),
  why: z.string().nullable(),
  rating: z.number().nullable(),
  ratingCount: z.number().int().nullable(),
  friendSignal: z.object({ kind: z.literal('visited'), name: z.string() }).nullable(),
});

export type MealDeckCard = z.infer<typeof mealDeckCardSchema>;

export const mealSwipeSchema = z.object({ placeId: id, liked: z.boolean() });

export type MealSwipe = z.infer<typeof mealSwipeSchema>;

export const mealDeckOutputSchema = z.object({
  round: z.number().int().min(1),
  fewMatches: z.boolean(),
  serverNow: z.number().int(),
  cards: z.array(mealDeckCardSchema),
  mySwipes: z.array(mealSwipeSchema),
  /**
   * Whether this viewer has seen the teach animation (always false for
   * guests). Optional so the committed WP4.3 contract fixture, written before
   * the field existed, keeps parsing; the server always sends it.
   */
  taught: z.boolean().optional(),
});

export type MealDeckOutput = z.infer<typeof mealDeckOutputSchema>;

export const mealSwipeInputSchema = z.object({
  id,
  placeId: id,
  liked: z.boolean(),
});

export const mealAddCandidateInputSchema = z.object({ id, placeId: id });
export const mealAddCandidateOutputSchema = z.object({ ok: z.boolean() });

export type MealSwipeInput = z.infer<typeof mealSwipeInputSchema>;

export const mealSwipeOutputSchema = z.object({
  swiped: z.number().int().min(0),
  done: z.boolean(),
  decision: mealDecisionSchema.nullable(),
});

export type MealSwipeOutput = z.infer<typeof mealSwipeOutputSchema>;

/** `meals.markTaught` takes no input; `{}` and an absent body both pass. */
export const mealMarkTaughtInputSchema = z.object({}).optional();

export type MealMarkTaughtInput = z.infer<typeof mealMarkTaughtInputSchema>;

export const mealMarkTaughtOutputSchema = z.object({ ok: z.literal(true) });

export type MealMarkTaughtOutput = z.infer<typeof mealMarkTaughtOutputSchema>;

export const mealDecideNowInputSchema = z.object({ id });

export type MealDecideNowInput = z.infer<typeof mealDecideNowInputSchema>;

export const mealDecideNowOutputSchema = z.object({ decision: mealDecisionSchema });

export type MealDecideNowOutput = z.infer<typeof mealDecideNowOutputSchema>;

export const mealRedealInputSchema = z.object({ id });

export type MealRedealInput = z.infer<typeof mealRedealInputSchema>;

export const mealRedealOutputSchema = z.object({ round: z.number().int().min(1) });

export type MealRedealOutput = z.infer<typeof mealRedealOutputSchema>;

// ---------------------------------------------------------------------------
// ETA and arrival
// ---------------------------------------------------------------------------

export const mealSetEtaInputSchema = z.object({
  id,
  minutes: z.number().int().min(0).max(MEAL_ETA_MAX_MIN).nullable(),
});

export type MealSetEtaInput = z.infer<typeof mealSetEtaInputSchema>;

export const mealSetEtaOutputSchema = z.object({ ok: z.literal(true) });

export type MealSetEtaOutput = z.infer<typeof mealSetEtaOutputSchema>;

export const mealClaimArrivalInputSchema = z.object({ id });

export type MealClaimArrivalInput = z.infer<typeof mealClaimArrivalInputSchema>;

export const mealClaimArrivalOutputSchema = z.discriminatedUnion('accepted', [
  z.object({ accepted: z.literal(true), arrivedAt: z.number().int() }),
  z.object({
    accepted: z.literal(false),
    reason: z.enum(['too_far', 'no_fix', 'window', 'not_decided']),
  }),
]);

export type MealClaimArrivalOutput = z.infer<typeof mealClaimArrivalOutputSchema>;

// ---------------------------------------------------------------------------
// guest
// ---------------------------------------------------------------------------

export const guestPreviewInputSchema = z.object({ token: z.string().min(1).max(256) });

export type GuestPreviewInput = z.infer<typeof guestPreviewInputSchema>;

export const guestPreviewOutputSchema = z.object({
  host: z.object({
    name: z.string(),
    species,
    colour,
    hat: hat.nullable(),
    acc: acc.nullable(),
  }),
  title: z.string(),
  meetAt: z.number().int(),
  meetLabel: z.string(),
  placeName: z.string().nullable(),
  mode: mealMode,
  state: mealState,
  memberNames: z.array(z.string()),
  joinedCount: z.number().int().min(0),
  capacity: z.number().int(),
  full: z.boolean(),
});

export type GuestPreviewOutput = z.infer<typeof guestPreviewOutputSchema>;

export const guestJoinInputSchema = z.object({
  token: z.string().min(1).max(256),
  nickname: z.string().trim().min(1).max(GUEST_NICKNAME_MAX).optional(),
});

export type GuestJoinInput = z.infer<typeof guestJoinInputSchema>;

export const guestJoinOutputSchema = z.object({
  mealId: id,
  as: z.enum(['guest', 'user']),
});

export type GuestJoinOutput = z.infer<typeof guestJoinOutputSchema>;

/** The live guest session (`guest.session`): null for anonymous or signed-in callers. */
export const guestSessionOutputSchema = z
  .object({
    mealId: id,
    nickname: z.string(),
  })
  .nullable();

export type GuestSessionOutput = z.infer<typeof guestSessionOutputSchema>;
