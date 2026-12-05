import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import { meals } from './meals';
import { boolCheck } from './checks';

export const preciseShares = sqliteTable('precise_shares', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  mealId: text('meal_id').references(() => meals.id, { onDelete: 'set null' }),
  startedAt: integer('started_at').notNull(),
  endsAt: integer('ends_at').notNull(),
  stoppedAt: integer('stopped_at'),
  createdAt: integer('created_at').notNull(),
});

export const preciseShareTargets = sqliteTable(
  'precise_share_targets',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => preciseShares.id, { onDelete: 'cascade' }),
    friendId: text('friend_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.shareId, table.friendId] })],
);

export const safetyContacts = sqliteTable(
  'safety_contacts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    phoneE164: text('phone_e164').notNull(),
    notifyAfterMeal: integer('notify_after_meal', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [check('safety_contacts_notify_after_meal_check', boolCheck(table.notifyAfterMeal))],
);
