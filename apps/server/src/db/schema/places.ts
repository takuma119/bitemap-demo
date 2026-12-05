import {
  CROWD_TAG_KEYS,
  CUISINE_KEYS,
  PLACE_EDIT_FIELD_KEYS,
  REPORT_KIND_KEYS,
} from '@bitemap/shared';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

import { users } from './accounts';
import {
  HOURS_SOURCES,
  PHOTO_SOURCES,
  PHOTO_STATUSES,
  PLACE_REPORT_STATUSES,
  PLACE_SOURCES,
  PLACE_STATUSES,
  RATING_SOURCES,
} from '../enums';
import { aboveCheck, boolCheck, enumCheck, rangeCheck } from './checks';

export const towns = sqliteTable('towns', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  short: text('short').notNull(),
  districtLabel: text('district_label').notNull(),
  centerLat: real('center_lat').notNull(),
  centerLng: real('center_lng').notNull(),
  radiusM: integer('radius_m').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const townZones = sqliteTable('town_zones', {
  id: text('id').primaryKey(),
  townId: text('town_id')
    .notNull()
    .references(() => towns.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  centerLat: real('center_lat').notNull(),
  centerLng: real('center_lng').notNull(),
  radiusM: integer('radius_m').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const townSpots = sqliteTable('town_spots', {
  id: text('id').primaryKey(),
  townId: text('town_id')
    .notNull()
    .references(() => towns.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  lat: real('lat').notNull(),
  lng: real('lng').notNull(),
  sort: integer('sort').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const places = sqliteTable(
  'places',
  {
    id: text('id').primaryKey(),
    townId: text('town_id').references(() => towns.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    category: text('category', { enum: CUISINE_KEYS }).notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    address: text('address'),
    priceMin: integer('price_min'),
    priceMax: integer('price_max'),
    phone: text('phone'),
    website: text('website'),
    source: text('source', { enum: PLACE_SOURCES }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    rating: real('rating'),
    ratingCount: integer('rating_count'),
    ratingSource: text('rating_source', { enum: RATING_SOURCES }),
    osmType: text('osm_type'),
    osmId: text('osm_id'),
    googlePlaceId: text('google_place_id'),
    hoursSource: text('hours_source', { enum: HOURS_SOURCES }).notNull(),
    hoursRaw: text('hours_raw', { mode: 'json' }).$type<unknown>(),
    hoursCheckedAt: integer('hours_checked_at'),
    status: text('status', { enum: PLACE_STATUSES }).notNull(),
    why: text('why'),
    searchName: text('search_name').notNull(),
    searchInitials: text('search_initials').notNull(),
    isMock: integer('is_mock', { mode: 'boolean' }).notNull(),
    updatedAt: integer('updated_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('places_lat_lng_idx').on(table.lat, table.lng),
    index('places_town_status_idx').on(table.townId, table.status),
    index('places_created_by_idx').on(table.createdBy),
    check('places_category_check', enumCheck(table.category, CUISINE_KEYS)),
    check('places_source_check', enumCheck(table.source, PLACE_SOURCES)),
    check('places_rating_source_check', enumCheck(table.ratingSource, RATING_SOURCES)),
    check('places_hours_source_check', enumCheck(table.hoursSource, HOURS_SOURCES)),
    check('places_status_check', enumCheck(table.status, PLACE_STATUSES)),
    check('places_is_mock_check', boolCheck(table.isMock)),
  ],
);

export const placeEdits = sqliteTable(
  'place_edits',
  {
    id: text('id').primaryKey(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    field: text('field', { enum: PLACE_EDIT_FIELD_KEYS }).notNull(),
    oldValue: text('old_value', { mode: 'json' }).$type<unknown>().notNull(),
    newValue: text('new_value', { mode: 'json' }).$type<unknown>().notNull(),
    held: integer('held', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
    revertedAt: integer('reverted_at'),
    revertedBy: text('reverted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('place_edits_place_created_idx').on(table.placeId, table.createdAt),
    check('place_edits_field_check', enumCheck(table.field, PLACE_EDIT_FIELD_KEYS)),
    check('place_edits_held_check', boolCheck(table.held)),
  ],
);

export const placeTagVotes = sqliteTable(
  'place_tag_votes',
  {
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    tagKey: text('tag_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.placeId, table.tagKey, table.userId] }),
    check('place_tag_votes_tag_key_check', enumCheck(table.tagKey, CROWD_TAG_KEYS)),
  ],
);

export const placeHours = sqliteTable(
  'place_hours',
  {
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    weekday: integer('weekday').notNull(),
    openMin: integer('open_min').notNull(),
    closeMin: integer('close_min').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.placeId, table.weekday, table.openMin] }),
    check('place_hours_weekday_check', rangeCheck(table.weekday, 0, 6)),
    check('place_hours_open_min_check', rangeCheck(table.openMin, 0, 1439)),
    check('place_hours_close_min_check', rangeCheck(table.closeMin, 1, 2880)),
    check('place_hours_order_check', aboveCheck(table.closeMin, table.openMin)),
  ],
);

export const placePhotos = sqliteTable(
  'place_photos',
  {
    id: text('id').primaryKey(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    source: text('source', { enum: PHOTO_SOURCES }).notNull(),
    path: text('path').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    status: text('status', { enum: PHOTO_STATUSES }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('place_photos_place_status_created_idx').on(table.placeId, table.status, table.createdAt),
    index('place_photos_user_created_idx').on(table.userId, table.createdAt),
    check('place_photos_source_check', enumCheck(table.source, PHOTO_SOURCES)),
    check('place_photos_status_check', enumCheck(table.status, PHOTO_STATUSES)),
  ],
);

export const placeReports = sqliteTable(
  'place_reports',
  {
    id: text('id').primaryKey(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: REPORT_KIND_KEYS }).notNull(),
    note: text('note'),
    status: text('status', { enum: PLACE_REPORT_STATUSES }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('place_reports_kind_check', enumCheck(table.kind, REPORT_KIND_KEYS)),
    check('place_reports_status_check', enumCheck(table.status, PLACE_REPORT_STATUSES)),
  ],
);

export const placeStats = sqliteTable('place_stats', {
  placeId: text('place_id')
    .primaryKey()
    .references(() => places.id, { onDelete: 'cascade' }),
  visitors180d: integer('visitors_180d').notNull(),
  returners180d: integer('returners_180d').notNull(),
  revisitRate: real('revisit_rate').notNull(),
  score: real('score').notNull(),
  stamps7d: integer('stamps_7d').notNull(),
  soloShare: real('solo_share').notNull(),
  updatedAt: integer('updated_at').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const favorites = sqliteTable(
  'favorites',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.placeId] })],
);

export const recentSearches = sqliteTable('recent_searches', {
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  query: text('query').notNull(),
  createdAt: integer('created_at').notNull(),
});
