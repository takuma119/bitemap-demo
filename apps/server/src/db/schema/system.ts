import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import { JOB_STATUSES } from '../enums';
import { enumCheck } from './checks';

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    refType: text('ref_type'),
    refId: text('ref_id'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    readAt: integer('read_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('notifications_user_created_idx').on(table.userId, table.createdAt)],
);

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  lastOkAt: integer('last_ok_at'),
  createdAt: integer('created_at').notNull(),
});

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    runAt: integer('run_at').notNull(),
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    /** Optional key that lets a pending job be replaced instead of duplicated. */
    dedupeKey: text('dedupe_key'),
    status: text('status', { enum: JOB_STATUSES }).notNull(),
    attempts: integer('attempts').notNull(),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('jobs_status_run_at_idx').on(table.status, table.runAt),
    uniqueIndex('jobs_kind_dedupe_pending')
      .on(table.kind, table.dedupeKey)
      .where(sql`${table.status} = 'pending' AND ${table.dedupeKey} IS NOT NULL`),
    check('jobs_status_check', enumCheck(table.status, JOB_STATUSES)),
  ],
);

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  target: text('target').notNull(),
  detail: text('detail', { mode: 'json' }).$type<unknown>().notNull(),
  createdAt: integer('created_at').notNull(),
});
