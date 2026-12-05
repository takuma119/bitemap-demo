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
import {
  CURRENCIES,
  ITEM_KINDS,
  ITEM_UNLOCK_KINDS,
  LEDGER_REASONS,
  USER_ITEM_SOURCES,
} from '../enums';
import { boolCheck, enumCheck, rangeCheck } from './checks';

export const ledger = sqliteTable(
  'ledger',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currency: text('currency', { enum: CURRENCIES }).notNull(),
    delta: integer('delta').notNull(),
    reason: text('reason', { enum: LEDGER_REASONS }).notNull(),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    day: text('day').notNull(),
    capped: integer('capped', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('ledger_user_day_idx').on(table.userId, table.day),
    uniqueIndex('ledger_reference_unique').on(
      table.userId,
      table.currency,
      table.reason,
      table.refType,
      table.refId,
    ),
    check('ledger_currency_check', enumCheck(table.currency, CURRENCIES)),
    check('ledger_reason_check', enumCheck(table.reason, LEDGER_REASONS)),
    check('ledger_capped_check', boolCheck(table.capped)),
  ],
);

export const checkins = sqliteTable(
  'checkins',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    streakIndex: integer('streak_index').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.day] }),
    check('checkins_streak_index_check', rangeCheck(table.streakIndex, 1, 7)),
  ],
);

export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ITEM_KINDS }).notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh').notNull(),
    priceBites: integer('price_bites'),
    unlockKind: text('unlock_kind', { enum: ITEM_UNLOCK_KINDS }),
    // The catalog rule without `kind` (which lives in unlock_kind).
    unlockParam: text('unlock_param', { mode: 'json' }).$type<Record<string, number | string>>(),
    sort: integer('sort').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('items_kind_check', enumCheck(table.kind, ITEM_KINDS)),
    check('items_unlock_kind_check', enumCheck(table.unlockKind, ITEM_UNLOCK_KINDS)),
  ],
);

export const userItems = sqliteTable(
  'user_items',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // NO ACTION (the FK default) blocks deleting an owned item and reports
    // SQLITE_CONSTRAINT_FOREIGNKEY; RESTRICT would report SQLITE_CONSTRAINT_TRIGGER.
    itemId: text('item_id')
      .notNull()
      .references(() => items.id),
    source: text('source', { enum: USER_ITEM_SOURCES }).notNull(),
    acquiredAt: integer('acquired_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.itemId] }),
    check('user_items_source_check', enumCheck(table.source, USER_ITEM_SOURCES)),
  ],
);
