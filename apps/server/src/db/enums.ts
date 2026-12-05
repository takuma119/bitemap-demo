/**
 * Enum value lists that the spec defines but packages/shared does not export.
 *
 * Each list is `as const`: it types the Drizzle column and feeds the table's
 * CHECK constraint. Lists that already live in @bitemap/shared (cuisines, food
 * keys, budget bands, visibility, species, colours, hats, accessories, titles,
 * crowd tags, report kinds and place-edit fields) are imported there instead.
 */

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['active', 'banned', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const PERSONA_KINDS = ['friend', 'stranger', 'history'] as const;
export type PersonaKind = (typeof PERSONA_KINDS)[number];

export const IDENTITY_PROVIDERS = ['line', 'google'] as const;
export type IdentityProvider = (typeof IDENTITY_PROVIDERS)[number];

export const GENDERS = ['female', 'male', 'other'] as const;
export type Gender = (typeof GENDERS)[number];

export const PLACE_SOURCES = ['mock', 'user', 'admin'] as const;
export type PlaceSource = (typeof PLACE_SOURCES)[number];

export const RATING_SOURCES = ['mock', 'google'] as const;
export type RatingSource = (typeof RATING_SOURCES)[number];

export const HOURS_SOURCES = ['mock', 'user', 'osm', 'google', 'none'] as const;
export type HoursSource = (typeof HOURS_SOURCES)[number];

export const PLACE_STATUSES = ['active', 'closed', 'hidden', 'deleted'] as const;
export type PlaceStatus = (typeof PLACE_STATUSES)[number];

export const PHOTO_SOURCES = ['mock', 'user'] as const;
export type PhotoSource = (typeof PHOTO_SOURCES)[number];

export const PHOTO_STATUSES = ['visible', 'hidden', 'deleted'] as const;
export type PhotoStatus = (typeof PHOTO_STATUSES)[number];

export const PLACE_REPORT_STATUSES = ['open', 'done', 'dismissed'] as const;
export type PlaceReportStatus = (typeof PLACE_REPORT_STATUSES)[number];

export const VISIT_STATUSES = ['dwelling', 'counted', 'voided', 'skipped'] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_METHODS = ['auto', 'manual'] as const;
export type VisitMethod = (typeof VISIT_METHODS)[number];

export const FRIENDSHIP_SOURCES = ['request', 'qr', 'meal', 'message_request', 'mock'] as const;
export type FriendshipSource = (typeof FRIENDSHIP_SOURCES)[number];

export const FRIEND_REQUEST_STATUSES = ['pending', 'accepted', 'declined', 'cancelled'] as const;
export type FriendRequestStatus = (typeof FRIEND_REQUEST_STATUSES)[number];

export const REPORT_TARGET_KINDS = [
  'user',
  'message',
  'meal',
  'place',
  'comment',
  'photo',
] as const;
export type ReportTargetKind = (typeof REPORT_TARGET_KINDS)[number];

export const REPORT_REASONS = [
  'harass',
  'scam',
  'inappropriate',
  'impersonation',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const MESSAGE_REQUEST_STATUSES = ['pending', 'accepted', 'deleted'] as const;
export type MessageRequestStatus = (typeof MESSAGE_REQUEST_STATUSES)[number];

export const CONVERSATION_KINDS = ['dm', 'meal'] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];

export const MESSAGE_KINDS = ['text', 'system', 'quick'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const INTENT_AUDIENCES = ['nearby', 'friends'] as const;
export type IntentAudience = (typeof INTENT_AUDIENCES)[number];

export const MEAL_MODES = ['swipe', 'fixed'] as const;
export type MealMode = (typeof MEAL_MODES)[number];

export const MEAL_STATES = ['choosing', 'decided', 'done', 'expired', 'cancelled'] as const;
export type MealState = (typeof MEAL_STATES)[number];

export const MEAL_DECISION_KINDS = [
  'unanimous',
  'most',
  'roulette',
  'host',
  'fixed',
  'fallback',
] as const;
export type MealDecisionKind = (typeof MEAL_DECISION_KINDS)[number];

export const MEAL_MEMBER_ROLES = ['host', 'member'] as const;
export type MealMemberRole = (typeof MEAL_MEMBER_ROLES)[number];

export const MEAL_MEMBER_STATUSES = [
  'invited',
  'requested',
  'joined',
  'declined',
  'left',
  'removed',
] as const;
export type MealMemberStatus = (typeof MEAL_MEMBER_STATUSES)[number];

export const ARRIVAL_METHODS = ['gps', 'manual'] as const;
export type ArrivalMethod = (typeof ARRIVAL_METHODS)[number];

export const MEAL_INVITE_STATUSES = ['pending', 'accepted', 'declined', 'expired'] as const;
export type MealInviteStatus = (typeof MEAL_INVITE_STATUSES)[number];

export const CURRENCIES = ['bites', 'xp'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const LEDGER_REASONS = [
  'stamp',
  'first_visit',
  'comment',
  'chengju',
  'checkin',
  'contribution',
  'welcome',
  'levelup',
  'purchase',
  'admin',
] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];

export const ITEM_KINDS = ['species', 'colour', 'hat', 'acc'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_UNLOCK_KINDS = [
  'onboarding',
  'cuisine_stamps',
  'meals_done',
  'level',
  'reward',
] as const;
export type ItemUnlockKind = (typeof ITEM_UNLOCK_KINDS)[number];

export const USER_ITEM_SOURCES = ['onboarding', 'purchase', 'unlock', 'reward'] as const;
export type UserItemSource = (typeof USER_ITEM_SOURCES)[number];

export const JOB_STATUSES = ['pending', 'done', 'failed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** profiles.clock_speed: 1× in normal use, 16× in the demo. Stored as an integer. */
export const CLOCK_SPEEDS = [1, 16] as const;
export type ClockSpeed = (typeof CLOCK_SPEEDS)[number];
