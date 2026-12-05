import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import { meals } from './meals';
import { places } from './places';
import { VISIT_METHODS, VISIT_STATUSES } from '../enums';
import { boolCheck, enumCheck, maxLengthCheck } from './checks';

export const visits = sqliteTable(
  'visits',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    visitDay: text('visit_day').notNull(),
    arrivedAt: integer('arrived_at').notNull(),
    pressedAt: integer('pressed_at'),
    countedAt: integer('counted_at'),
    status: text('status', { enum: VISIT_STATUSES }).notNull(),
    method: text('method', { enum: VISIT_METHODS }),
    mealId: text('meal_id').references(() => meals.id, { onDelete: 'set null' }),
    comment: text('comment'),
    commentAt: integer('comment_at'),
    commentHidden: integer('comment_hidden', { mode: 'boolean' }).notNull(),
    spoofed: integer('spoofed', { mode: 'boolean' }).notNull(),
    isMock: integer('is_mock', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('visits_counted_unique')
      .on(table.userId, table.placeId, table.visitDay)
      .where(sql`${table.status} = 'counted'`),
    index('visits_place_status_counted_idx').on(table.placeId, table.status, table.countedAt),
    check('visits_status_check', enumCheck(table.status, VISIT_STATUSES)),
    check('visits_method_check', enumCheck(table.method, VISIT_METHODS)),
    check('visits_comment_length_check', maxLengthCheck(table.comment, 30)),
    check('visits_comment_hidden_check', boolCheck(table.commentHidden)),
    check('visits_spoofed_check', boolCheck(table.spoofed)),
    check('visits_is_mock_check', boolCheck(table.isMock)),
  ],
);
