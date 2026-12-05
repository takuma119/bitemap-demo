import { FOOD_KEYS } from '@bitemap/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import { meals } from './meals';
import {
  CONVERSATION_KINDS,
  FRIEND_REQUEST_STATUSES,
  FRIENDSHIP_SOURCES,
  INTENT_AUDIENCES,
  MESSAGE_KINDS,
  MESSAGE_REQUEST_STATUSES,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_KINDS,
} from '../enums';
import { boolCheck, enumCheck, maxLengthCheck, rangeCheck } from './checks';

export const friendships = sqliteTable(
  'friendships',
  {
    userLow: text('user_low')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userHigh: text('user_high')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source', { enum: FRIENDSHIP_SOURCES }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userLow, table.userHigh] }),
    check('friendships_source_check', enumCheck(table.source, FRIENDSHIP_SOURCES)),
    check('friendships_order_check', sql`${table.userLow} < ${table.userHigh}`),
  ],
);

export const friendRequests = sqliteTable(
  'friend_requests',
  {
    id: text('id').primaryKey(),
    fromUserId: text('from_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUserId: text('to_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: FRIEND_REQUEST_STATUSES }).notNull(),
    decidedAt: integer('decided_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('friend_requests_status_check', enumCheck(table.status, FRIEND_REQUEST_STATUSES)),
  ],
);

export const blocks = sqliteTable(
  'blocks',
  {
    blockerId: text('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: text('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.blockerId, table.blockedId] })],
);

export const reports = sqliteTable(
  'reports',
  {
    id: text('id').primaryKey(),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Polymorphic: target_kind decides which table target_id points at.
    targetKind: text('target_kind', { enum: REPORT_TARGET_KINDS }).notNull(),
    targetId: text('target_id').notNull(),
    targetUserId: text('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: REPORT_REASONS }).notNull(),
    note: text('note'),
    status: text('status', { enum: REPORT_STATUSES }).notNull(),
    resolvedAt: integer('resolved_at'),
    resolverId: text('resolver_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('reports_target_kind_check', enumCheck(table.targetKind, REPORT_TARGET_KINDS)),
    check('reports_reason_check', enumCheck(table.reason, REPORT_REASONS)),
    check('reports_status_check', enumCheck(table.status, REPORT_STATUSES)),
  ],
);

export const intents = sqliteTable(
  'intents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    foodKey: text('food_key', { enum: FOOD_KEYS }).notNull(),
    untilAt: integer('until_at').notNull(),
    seats: integer('seats').notNull(),
    audience: text('audience', { enum: INTENT_AUDIENCES }).notNull(),
    endedAt: integer('ended_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('intents_active_user_unique')
      .on(table.userId)
      .where(sql`${table.endedAt} IS NULL`),
    check('intents_food_key_check', enumCheck(table.foodKey, FOOD_KEYS)),
    check('intents_seats_check', rangeCheck(table.seats, 1, 3)),
    check('intents_audience_check', enumCheck(table.audience, INTENT_AUDIENCES)),
  ],
);

export const messageRequests = sqliteTable(
  'message_requests',
  {
    id: text('id').primaryKey(),
    fromUserId: text('from_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUserId: text('to_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    intentId: text('intent_id').references(() => intents.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    status: text('status', { enum: MESSAGE_REQUEST_STATUSES }).notNull(),
    decidedAt: integer('decided_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('message_requests_pending_unique')
      .on(table.fromUserId, table.toUserId)
      .where(sql`${table.status} = 'pending'`),
    check('message_requests_status_check', enumCheck(table.status, MESSAGE_REQUEST_STATUSES)),
    check('message_requests_body_length_check', maxLengthCheck(table.body, 80)),
  ],
);

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: CONVERSATION_KINDS }).notNull(),
    mealId: text('meal_id')
      .unique()
      .references(() => meals.id, { onDelete: 'cascade' }),
    dmKey: text('dm_key').unique(),
    lastMessageAt: integer('last_message_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [check('conversations_kind_check', enumCheck(table.kind, CONVERSATION_KINDS))],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    // NULL sender means the system; otherwise `u:<id>` / `g:<id>`.
    senderKey: text('sender_key'),
    kind: text('kind', { enum: MESSAGE_KINDS }).notNull(),
    body: text('body').notNull(),
    clientId: text('client_id'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('messages_conversation_client_unique').on(table.conversationId, table.clientId),
    index('messages_conversation_id_idx').on(table.conversationId, table.id),
    check('messages_kind_check', enumCheck(table.kind, MESSAGE_KINDS)),
  ],
);

export const conversationMembers = sqliteTable(
  'conversation_members',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    memberKey: text('member_key').notNull(),
    lastReadMessageId: text('last_read_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    muted: integer('muted', { mode: 'boolean' }).notNull(),
    joinedAt: integer('joined_at').notNull(),
    leftAt: integer('left_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.memberKey] }),
    check('conversation_members_muted_check', boolCheck(table.muted)),
  ],
);
