import { COLOUR_KEYS, FOOD_KEYS, SPECIES_KEYS } from '@bitemap/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import { places, townSpots } from './places';
import {
  ARRIVAL_METHODS,
  MEAL_DECISION_KINDS,
  MEAL_INVITE_STATUSES,
  MEAL_MEMBER_ROLES,
  MEAL_MEMBER_STATUSES,
  MEAL_MODES,
  MEAL_STATES,
} from '../enums';
import { boolCheck, enumCheck, maxLengthCheck, rangeCheck } from './checks';

export const meals = sqliteTable(
  'meals',
  {
    id: text('id').primaryKey(),
    hostUserId: text('host_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    meetAt: integer('meet_at').notNull(),
    meetLat: real('meet_lat').notNull(),
    meetLng: real('meet_lng').notNull(),
    meetLabel: text('meet_label').notNull(),
    meetSpotId: text('meet_spot_id').references(() => townSpots.id, { onDelete: 'set null' }),
    mode: text('mode', { enum: MEAL_MODES }).notNull(),
    placeId: text('place_id').references(() => places.id, { onDelete: 'set null' }),
    state: text('state', { enum: MEAL_STATES }).notNull(),
    budgetMax: integer('budget_max'),
    openToNearby: integer('open_to_nearby', { mode: 'boolean' }).notNull(),
    approvalRequired: integer('approval_required', { mode: 'boolean' }).notNull(),
    womenOnly: integer('women_only', { mode: 'boolean' }).notNull(),
    sameSchoolOnly: integer('same_school_only', { mode: 'boolean' }).notNull(),
    capacity: integer('capacity').notNull().default(5),
    deckRound: integer('deck_round').notNull().default(1),
    decidedAt: integer('decided_at'),
    decisionKind: text('decision_kind', { enum: MEAL_DECISION_KINDS }),
    rouletteSeed: text('roulette_seed'),
    spinStartAt: integer('spin_start_at'),
    doneAt: integer('done_at'),
    isMock: integer('is_mock', { mode: 'boolean' }).notNull(),
    updatedAt: integer('updated_at').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('meals_mode_check', enumCheck(table.mode, MEAL_MODES)),
    check('meals_state_check', enumCheck(table.state, MEAL_STATES)),
    check('meals_decision_kind_check', enumCheck(table.decisionKind, MEAL_DECISION_KINDS)),
    check('meals_open_to_nearby_check', boolCheck(table.openToNearby)),
    check('meals_approval_required_check', boolCheck(table.approvalRequired)),
    check('meals_women_only_check', boolCheck(table.womenOnly)),
    check('meals_same_school_only_check', boolCheck(table.sameSchoolOnly)),
    check('meals_is_mock_check', boolCheck(table.isMock)),
  ],
);

export const mealFoodFilters = sqliteTable(
  'meal_food_filters',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    foodKey: text('food_key', { enum: FOOD_KEYS }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.foodKey] }),
    check('meal_food_filters_food_key_check', enumCheck(table.foodKey, FOOD_KEYS)),
  ],
);

export const mealGuests = sqliteTable(
  'meal_guests',
  {
    id: text('id').primaryKey(),
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    nickname: text('nickname').notNull(),
    species: text('species', { enum: SPECIES_KEYS }).notNull(),
    colour: text('colour', { enum: COLOUR_KEYS }).notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('meal_guests_nickname_length_check', maxLengthCheck(table.nickname, 12)),
    check('meal_guests_species_check', enumCheck(table.species, SPECIES_KEYS)),
    check('meal_guests_colour_check', enumCheck(table.colour, COLOUR_KEYS)),
  ],
);

export const mealMembers = sqliteTable(
  'meal_members',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    memberKey: text('member_key').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    guestId: text('guest_id').references(() => mealGuests.id, { onDelete: 'cascade' }),
    role: text('role', { enum: MEAL_MEMBER_ROLES }).notNull(),
    status: text('status', { enum: MEAL_MEMBER_STATUSES }).notNull(),
    joinedAt: integer('joined_at').notNull(),
    swipeDoneAt: integer('swipe_done_at'),
    etaMin: integer('eta_min'),
    etaAt: integer('eta_at'),
    arrivedAt: integer('arrived_at'),
    arrivalMethod: text('arrival_method', { enum: ARRIVAL_METHODS }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.memberKey] }),
    index('meal_members_user_status_idx').on(table.userId, table.status),
    check('meal_members_role_check', enumCheck(table.role, MEAL_MEMBER_ROLES)),
    check('meal_members_status_check', enumCheck(table.status, MEAL_MEMBER_STATUSES)),
    check('meal_members_arrival_method_check', enumCheck(table.arrivalMethod, ARRIVAL_METHODS)),
    check(
      'meal_members_identity_check',
      sql`(
        (${table.userId} IS NOT NULL AND ${table.guestId} IS NULL AND ${table.memberKey} = 'u:' || ${table.userId})
        OR (${table.userId} IS NULL AND ${table.guestId} IS NOT NULL AND ${table.memberKey} = 'g:' || ${table.guestId})
      )`,
    ),
  ],
);

export const mealCandidates = sqliteTable(
  'meal_candidates',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    deckRound: integer('deck_round').notNull(),
    position: integer('position').notNull(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    why: text('why'),
    /** The frozen §8.3 deck score for this candidate. */
    score: real('score').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.deckRound, table.position] }),
    uniqueIndex('meal_candidates_unique').on(table.mealId, table.deckRound, table.placeId),
    check('meal_candidates_position_check', rangeCheck(table.position, 0, 5)),
  ],
);

export const mealSwipes = sqliteTable(
  'meal_swipes',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    deckRound: integer('deck_round').notNull(),
    memberKey: text('member_key').notNull(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    liked: integer('liked', { mode: 'boolean' }).notNull(),
    at: integer('at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.deckRound, table.memberKey, table.placeId] }),
    foreignKey({
      columns: [table.mealId, table.memberKey],
      foreignColumns: [mealMembers.mealId, mealMembers.memberKey],
    }).onDelete('cascade'),
    check('meal_swipes_liked_check', boolCheck(table.liked)),
  ],
);

export const mealOptions = sqliteTable(
  'meal_options',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    score: real('score').notNull().default(0),
    addedByMemberKey: text('added_by_member_key').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.placeId] }),
    uniqueIndex('meal_options_position_unique').on(table.mealId, table.position),
    foreignKey({
      columns: [table.mealId, table.addedByMemberKey],
      foreignColumns: [mealMembers.mealId, mealMembers.memberKey],
    }).onDelete('cascade'),
    check('meal_options_position_check', sql`${table.position} >= 0`),
    check('meal_options_created_at_check', sql`${table.createdAt} >= 0`),
  ],
);

export const mealVotes = sqliteTable(
  'meal_votes',
  {
    mealId: text('meal_id').notNull(),
    memberKey: text('member_key').notNull(),
    placeId: text('place_id').notNull(),
    votedAt: integer('voted_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mealId, table.memberKey, table.placeId] }),
    foreignKey({
      columns: [table.mealId, table.memberKey],
      foreignColumns: [mealMembers.mealId, mealMembers.memberKey],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.mealId, table.placeId],
      foreignColumns: [mealOptions.mealId, mealOptions.placeId],
    }).onDelete('cascade'),
    check('meal_votes_voted_at_check', sql`${table.votedAt} >= 0`),
    check('meal_votes_created_at_check', sql`${table.createdAt} >= 0`),
  ],
);

export const mealRoulette = sqliteTable(
  'meal_roulette',
  {
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.mealId, table.position] })],
);

export const mealInvites = sqliteTable(
  'meal_invites',
  {
    id: text('id').primaryKey(),
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    fromUserId: text('from_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUserId: text('to_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    note: text('note'),
    status: text('status', { enum: MEAL_INVITE_STATUSES }).notNull(),
    respondedAt: integer('responded_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [check('meal_invites_status_check', enumCheck(table.status, MEAL_INVITE_STATUSES))],
);

export const mealLinks = sqliteTable('meal_links', {
  // The spec calls token_hash the primary key; a UNIQUE NOT NULL column keeps
  // that identity while surfacing a duplicate as SQLITE_CONSTRAINT_UNIQUE.
  tokenHash: text('token_hash').notNull().unique(),
  mealId: text('meal_id')
    .notNull()
    .references(() => meals.id, { onDelete: 'cascade' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
});
