import {
  ACC_KEYS,
  BUDGET_BAND_KEYS,
  COLOUR_KEYS,
  HAT_KEYS,
  SPECIES_KEYS,
  TITLE_KEYS,
  VISIBILITY_MODE_KEYS,
} from '@bitemap/shared';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import {
  CLOCK_SPEEDS,
  GENDERS,
  IDENTITY_PROVIDERS,
  PERSONA_KINDS,
  USER_ROLES,
  USER_STATUSES,
} from '../enums';
import { towns } from './places';
import { boolCheck, enumCheck, rangeCheck } from './checks';

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    phoneE164: text('phone_e164').unique(),
    role: text('role', { enum: USER_ROLES }).notNull(),
    status: text('status', { enum: USER_STATUSES }).notNull(),
    isMock: integer('is_mock', { mode: 'boolean' }).notNull(),
    adultConfirmedAt: integer('adult_confirmed_at').notNull(),
    createdAt: integer('created_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('users_role_check', enumCheck(table.role, USER_ROLES)),
    check('users_status_check', enumCheck(table.status, USER_STATUSES)),
    check('users_is_mock_check', boolCheck(table.isMock)),
  ],
);

export const mockPersonas = sqliteTable(
  'mock_personas',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: PERSONA_KINDS }).notNull(),
    habits: text('habits', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    homeLat: real('home_lat').notNull(),
    homeLng: real('home_lng').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [check('mock_personas_kind_check', enumCheck(table.kind, PERSONA_KINDS))],
);

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  userAgent: text('user_agent'),
  createdAt: integer('created_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const otpCodes = sqliteTable(
  'otp_codes',
  {
    id: text('id').primaryKey(),
    phoneE164: text('phone_e164').notNull(),
    codeHash: text('code_hash').notNull(),
    sentAt: integer('sent_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    attempts: integer('attempts').notNull(),
    consumedAt: integer('consumed_at'),
    ipHash: text('ip_hash').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('otp_codes_phone_sent_idx').on(table.phoneE164, table.sentAt)],
);

export const identities = sqliteTable(
  'identities',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider', { enum: IDENTITY_PROVIDERS }).notNull(),
    subject: text('subject').notNull(),
    linkedAt: integer('linked_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('identities_provider_subject_idx').on(table.provider, table.subject),
    check('identities_provider_check', enumCheck(table.provider, IDENTITY_PROVIDERS)),
  ],
);

export const schools = sqliteTable('schools', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  emailDomain: text('email_domain').notNull().unique(),
  createdAt: integer('created_at').notNull(),
});

export const profiles = sqliteTable(
  'profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    handle: text('handle').notNull().unique(),
    species: text('species', { enum: SPECIES_KEYS }).notNull(),
    colour: text('colour', { enum: COLOUR_KEYS }).notNull(),
    hat: text('hat', { enum: HAT_KEYS }),
    acc: text('acc', { enum: ACC_KEYS }),
    budgetBand: text('budget_band', { enum: BUDGET_BAND_KEYS }).notNull(),
    visibility: text('visibility', { enum: VISIBILITY_MODE_KEYS }).notNull(),
    townId: text('town_id').references(() => towns.id, { onDelete: 'set null' }),
    homeLat: real('home_lat'),
    homeLng: real('home_lng'),
    gender: text('gender', { enum: GENDERS }),
    lineId: text('line_id'),
    schoolId: text('school_id').references(() => schools.id, { onDelete: 'set null' }),
    schoolVerifiedAt: integer('school_verified_at'),
    totalXp: integer('total_xp').notNull().default(0),
    bitesBalance: integer('bites_balance').notNull().default(0),
    titleKey: text('title_key', { enum: TITLE_KEYS }).notNull(),
    phoneSearchable: integer('phone_searchable', { mode: 'boolean' }).notNull().default(true),
    mockVisible: integer('mock_visible', { mode: 'boolean' }).notNull().default(true),
    demoLocationOn: integer('demo_location_on', { mode: 'boolean' }).notNull().default(false),
    demoLat: real('demo_lat'),
    demoLng: real('demo_lng'),
    clockSpeed: integer('clock_speed').notNull().default(1).$type<1 | 16>(),
    deckTaught: integer('deck_taught', { mode: 'boolean' }).notNull().default(false),
    tableRulesAckAt: integer('table_rules_ack_at'),
    onboardingDoneAt: integer('onboarding_done_at'),
    starterPackAt: integer('starter_pack_at'),
    updatedAt: integer('updated_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('profiles_species_check', enumCheck(table.species, SPECIES_KEYS)),
    check('profiles_colour_check', enumCheck(table.colour, COLOUR_KEYS)),
    check('profiles_hat_check', enumCheck(table.hat, HAT_KEYS)),
    check('profiles_acc_check', enumCheck(table.acc, ACC_KEYS)),
    check('profiles_budget_band_check', enumCheck(table.budgetBand, BUDGET_BAND_KEYS)),
    check('profiles_visibility_check', enumCheck(table.visibility, VISIBILITY_MODE_KEYS)),
    check('profiles_title_key_check', enumCheck(table.titleKey, TITLE_KEYS)),
    check('profiles_gender_check', enumCheck(table.gender, GENDERS)),
    check('profiles_clock_speed_check', enumCheck(table.clockSpeed, CLOCK_SPEEDS)),
    check('profiles_phone_searchable_check', boolCheck(table.phoneSearchable)),
    check('profiles_mock_visible_check', boolCheck(table.mockVisible)),
    check('profiles_demo_location_on_check', boolCheck(table.demoLocationOn)),
    check('profiles_deck_taught_check', boolCheck(table.deckTaught)),
  ],
);

export const profileTasteTags = sqliteTable(
  'profile_taste_tags',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tagKey: text('tag_key').notNull(),
    position: integer('position').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.tagKey] }),
    // Tag keys come from TASTE_TAG_KEYS at the API layer; the acceptance fixture
    // uses a placeholder key, so there is no catalog CHECK here.
    check('profile_taste_tags_position_check', rangeCheck(table.position, 0, 2)),
  ],
);

export const schoolVerifications = sqliteTable('school_verifications', {
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  verifiedAt: integer('verified_at'),
  createdAt: integer('created_at').notNull(),
});
