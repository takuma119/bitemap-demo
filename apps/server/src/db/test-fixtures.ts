import type Database from 'better-sqlite3';
import { systemClock } from '@bitemap/shared';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRuntimeIds } from '../ids';

/** Repository root, derived from this file's location (apps/server/src/db). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

export type SqlValue = string | number | bigint | null | Uint8Array;
export type RowValues = Record<string, SqlValue>;
export type DbRow = Record<string, unknown>;

const FIXTURE_NOW = 1_800_000_000_000;

/** Wire schemas require UUIDv7 ids, so fixtures mint them the same way the app does. */
const fixtureIds = createRuntimeIds(systemClock);

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function randomHash(): string {
  return randomUUID().replaceAll('-', '');
}

/** A complete row for `table`, with every spec column filled in explicitly. */
export interface FixtureRefs {
  userId?: string;
  otherUserId?: string;
  townId?: string;
  spotId?: string;
  schoolId?: string;
  placeId?: string;
  mealId?: string;
  guestId?: string;
  conversationId?: string;
  messageId?: string;
  intentId?: string;
  shareId?: string;
  itemId?: string;
  memberKey?: string;
  handle?: string;
  phone?: string;
}

export function validRow(table: string, refs: Partial<FixtureRefs> = {}): RowValues {
  const userId = refs.userId ?? randomUUID();
  const otherUserId = refs.otherUserId ?? randomUUID();
  const townId = refs.townId ?? null;
  const spotId = refs.spotId ?? null;
  const schoolId = refs.schoolId ?? null;
  const placeId = refs.placeId ?? randomUUID();
  const mealId = refs.mealId ?? randomUUID();
  const guestId = refs.guestId ?? randomUUID();
  const conversationId = refs.conversationId ?? randomUUID();
  const intentId = refs.intentId ?? randomUUID();
  const shareId = refs.shareId ?? randomUUID();
  const itemId = refs.itemId ?? `hat:test-${randomHash()}`;
  const itemKey = itemId.startsWith('hat:') ? itemId.slice('hat:'.length) : itemId;
  const memberKey = refs.memberKey ?? `u:${userId}`;
  const [friendLow, friendHigh] =
    userId < otherUserId ? [userId, otherUserId] : [otherUserId, userId];

  switch (table) {
    case 'users':
      return {
        id: userId,
        phone_e164: refs.phone ?? null,
        role: 'user',
        status: 'active',
        is_mock: 0,
        adult_confirmed_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
        deleted_at: null,
      };
    case 'mock_personas':
      return {
        user_id: userId,
        kind: 'friend',
        habits: '{}',
        home_lat: 24.956,
        home_lng: 121.24,
        created_at: FIXTURE_NOW,
      };
    case 'sessions':
      return {
        id: randomUUID(),
        user_id: userId,
        token_hash: randomHash(),
        user_agent: 'vitest',
        created_at: FIXTURE_NOW,
        last_seen_at: FIXTURE_NOW,
        expires_at: FIXTURE_NOW + 3_600_000,
      };
    case 'otp_codes':
      return {
        id: randomUUID(),
        phone_e164: '+886912000002',
        code_hash: randomHash(),
        sent_at: FIXTURE_NOW,
        expires_at: FIXTURE_NOW + 300_000,
        attempts: 0,
        consumed_at: null,
        ip_hash: randomHash(),
        created_at: FIXTURE_NOW,
      };
    case 'identities':
      return {
        user_id: userId,
        provider: 'line',
        subject: randomHash(),
        linked_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'profiles':
      return {
        user_id: userId,
        display_name: '測試',
        handle: refs.handle ?? `h_${randomHash()}`,
        species: 'pig',
        colour: 'orig',
        hat: null,
        acc: null,
        budget_band: 'any',
        visibility: 'anon',
        town_id: townId,
        home_lat: null,
        home_lng: null,
        gender: null,
        line_id: null,
        school_id: schoolId,
        school_verified_at: null,
        total_xp: 0,
        bites_balance: 0,
        title_key: 'newbie',
        phone_searchable: 1,
        mock_visible: 1,
        demo_location_on: 0,
        demo_lat: null,
        demo_lng: null,
        clock_speed: 1,
        deck_taught: 0,
        table_rules_ack_at: null,
        onboarding_done_at: null,
        updated_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'profile_taste_tags':
      return {
        user_id: userId,
        tag_key: 'spicy',
        position: 0,
        created_at: FIXTURE_NOW,
      };
    case 'schools':
      return {
        id: schoolId ?? randomUUID(),
        name: '中原大學',
        email_domain: `${randomHash()}.edu.tw`,
        created_at: FIXTURE_NOW,
      };
    case 'school_verifications':
      return {
        user_id: userId,
        email: `${randomHash()}@example.edu.tw`,
        code_hash: randomHash(),
        expires_at: FIXTURE_NOW + 600_000,
        verified_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'towns':
      return {
        id: townId ?? randomUUID(),
        slug: `town-${randomHash()}`,
        name: '中原大學',
        short: '中原',
        district_label: '中原商圈',
        center_lat: 24.956,
        center_lng: 121.24,
        radius_m: 1_200,
        created_at: FIXTURE_NOW,
      };
    case 'town_zones':
      return {
        id: randomUUID(),
        town_id: townId ?? randomUUID(),
        name: '夜市一帶',
        center_lat: 24.956,
        center_lng: 121.24,
        radius_m: 300,
        created_at: FIXTURE_NOW,
      };
    case 'town_spots':
      return {
        id: spotId ?? randomUUID(),
        town_id: townId ?? randomUUID(),
        name: '校門口',
        lat: 24.956,
        lng: 121.24,
        sort: 0,
        created_at: FIXTURE_NOW,
      };
    case 'places':
      return {
        id: placeId,
        town_id: townId,
        name: '測試店',
        category: 'ramen',
        lat: 24.956,
        lng: 121.24,
        address: '實踐路 1 號',
        price_min: 100,
        price_max: 200,
        phone: '03-1234567',
        website: 'https://example.invalid',
        source: 'mock',
        created_by: null,
        rating: 4.5,
        rating_count: 10,
        rating_source: 'mock',
        osm_type: null,
        osm_id: null,
        google_place_id: null,
        hours_source: 'mock',
        hours_raw: '{}',
        hours_checked_at: FIXTURE_NOW,
        status: 'active',
        why: null,
        search_name: '測試店',
        search_initials: 'ㄘㄕㄉ',
        is_mock: 1,
        updated_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'place_edits':
      return {
        id: randomUUID(),
        place_id: placeId,
        user_id: userId,
        field: 'name',
        old_value: '{}',
        new_value: '{}',
        held: 0,
        created_at: FIXTURE_NOW,
        reverted_at: null,
        reverted_by: null,
      };
    case 'place_tag_votes':
      return {
        place_id: placeId,
        tag_key: 'solo_ok',
        user_id: userId,
        created_at: FIXTURE_NOW,
      };
    case 'place_hours':
      return {
        place_id: placeId,
        weekday: 0,
        open_min: 600,
        close_min: 700,
        created_at: FIXTURE_NOW,
      };
    case 'place_photos':
      return {
        id: randomUUID(),
        place_id: placeId,
        user_id: null,
        source: 'mock',
        path: 'photos/test.jpg',
        width: 100,
        height: 100,
        bytes: 1_000,
        status: 'visible',
        created_at: FIXTURE_NOW,
      };
    case 'place_reports':
      return {
        id: randomUUID(),
        place_id: placeId,
        user_id: userId,
        kind: 'other',
        note: '',
        status: 'open',
        created_at: FIXTURE_NOW,
      };
    case 'place_stats':
      return {
        place_id: placeId,
        visitors_180d: 10,
        returners_180d: 5,
        revisit_rate: 0.5,
        score: 0.5,
        stamps_7d: 1,
        solo_share: 0.5,
        updated_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'favorites':
      return { user_id: userId, place_id: placeId, created_at: FIXTURE_NOW };
    case 'recent_searches':
      return { user_id: userId, query: '拉麵', created_at: FIXTURE_NOW };
    case 'visits':
      return {
        id: randomUUID(),
        user_id: userId,
        place_id: placeId,
        visit_day: '2026-12-01',
        arrived_at: FIXTURE_NOW,
        pressed_at: FIXTURE_NOW,
        counted_at: FIXTURE_NOW,
        status: 'counted',
        method: 'auto',
        meal_id: null,
        comment: null,
        comment_at: null,
        comment_hidden: 0,
        spoofed: 0,
        is_mock: 0,
        created_at: FIXTURE_NOW,
      };
    case 'friendships':
      return {
        user_low: friendLow,
        user_high: friendHigh,
        source: 'request',
        created_at: FIXTURE_NOW,
      };
    case 'friend_requests':
      return {
        id: randomUUID(),
        from_user_id: userId,
        to_user_id: otherUserId,
        status: 'pending',
        decided_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'blocks':
      return { blocker_id: userId, blocked_id: otherUserId, created_at: FIXTURE_NOW };
    case 'reports':
      return {
        id: randomUUID(),
        reporter_id: userId,
        target_kind: 'user',
        target_id: otherUserId,
        target_user_id: null,
        reason: 'other',
        note: '',
        status: 'open',
        resolved_at: null,
        resolver_id: null,
        created_at: FIXTURE_NOW,
      };
    case 'message_requests':
      return {
        id: randomUUID(),
        from_user_id: userId,
        to_user_id: otherUserId,
        intent_id: null,
        body: '嗨',
        status: 'pending',
        decided_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'conversations':
      return {
        id: conversationId,
        kind: 'dm',
        meal_id: null,
        dm_key: `${friendLow}|${friendHigh}`,
        last_message_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'conversation_members':
      return {
        conversation_id: conversationId,
        member_key: `u:${userId}`,
        last_read_message_id: null,
        muted: 0,
        joined_at: FIXTURE_NOW,
        left_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'messages':
      return {
        id: randomUUID(),
        conversation_id: conversationId,
        sender_key: `u:${userId}`,
        kind: 'text',
        body: '嗨',
        client_id: randomUUID(),
        created_at: FIXTURE_NOW,
      };
    case 'intents':
      return {
        id: intentId,
        user_id: userId,
        food_key: 'any',
        until_at: FIXTURE_NOW + 3_600_000,
        seats: 2,
        audience: 'nearby',
        ended_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'meals':
      return {
        id: mealId,
        host_user_id: userId,
        title: '測試飯局',
        meet_at: FIXTURE_NOW,
        meet_lat: 24.956,
        meet_lng: 121.24,
        meet_label: '校門口',
        meet_spot_id: null,
        mode: 'swipe',
        place_id: null,
        state: 'choosing',
        budget_max: null,
        open_to_nearby: 0,
        approval_required: 0,
        women_only: 0,
        same_school_only: 0,
        capacity: 5,
        deck_round: 1,
        decided_at: null,
        decision_kind: null,
        roulette_seed: null,
        spin_start_at: null,
        done_at: null,
        is_mock: 0,
        updated_at: FIXTURE_NOW,
        version: 1,
        created_at: FIXTURE_NOW,
      };
    case 'meal_food_filters':
      return { meal_id: mealId, food_key: 'ramen', created_at: FIXTURE_NOW };
    case 'meal_members':
      return {
        meal_id: mealId,
        member_key: memberKey,
        user_id: userId,
        guest_id: null,
        role: 'host',
        status: 'joined',
        joined_at: FIXTURE_NOW,
        swipe_done_at: null,
        eta_min: null,
        eta_at: null,
        arrived_at: null,
        arrival_method: null,
        created_at: FIXTURE_NOW,
      };
    case 'meal_guests':
      return {
        id: guestId,
        meal_id: mealId,
        nickname: '訪客',
        species: 'pig',
        colour: 'orig',
        token_hash: randomHash(),
        created_at: FIXTURE_NOW,
      };
    case 'meal_candidates':
      return {
        meal_id: mealId,
        deck_round: 1,
        position: 0,
        place_id: placeId,
        why: null,
        created_at: FIXTURE_NOW,
      };
    case 'meal_swipes':
      return {
        meal_id: mealId,
        deck_round: 1,
        member_key: memberKey,
        place_id: placeId,
        liked: 0,
        at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'meal_roulette':
      return {
        meal_id: mealId,
        position: 0,
        place_id: placeId,
        created_at: FIXTURE_NOW,
      };
    case 'meal_invites':
      return {
        id: randomUUID(),
        meal_id: mealId,
        from_user_id: otherUserId,
        to_user_id: userId,
        note: '一起吃',
        status: 'pending',
        responded_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'meal_links':
      return {
        token_hash: randomHash(),
        meal_id: mealId,
        created_by: userId,
        expires_at: FIXTURE_NOW + 86_400_000,
        created_at: FIXTURE_NOW,
      };
    case 'ledger':
      return {
        id: randomUUID(),
        user_id: userId,
        currency: 'bites',
        delta: 10,
        reason: 'stamp',
        ref_type: 'visit',
        ref_id: randomUUID(),
        day: '2026-12-01',
        capped: 0,
        created_at: FIXTURE_NOW,
      };
    case 'checkins':
      return {
        user_id: userId,
        day: '2026-12-01',
        streak_index: 1,
        created_at: FIXTURE_NOW,
      };
    case 'items':
      return {
        id: itemId,
        kind: 'hat',
        key: itemKey,
        name_zh: '測試帽',
        price_bites: 450,
        unlock_kind: 'level',
        unlock_param: 1,
        sort: 0,
        created_at: FIXTURE_NOW,
      };
    case 'user_items':
      return {
        user_id: userId,
        item_id: itemId,
        source: 'onboarding',
        acquired_at: FIXTURE_NOW,
        created_at: FIXTURE_NOW,
      };
    case 'precise_shares':
      return {
        id: shareId,
        user_id: userId,
        meal_id: null,
        started_at: FIXTURE_NOW,
        ends_at: FIXTURE_NOW + 3_600_000,
        stopped_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'precise_share_targets':
      return { share_id: shareId, friend_id: otherUserId, created_at: FIXTURE_NOW };
    case 'safety_contacts':
      return {
        id: randomUUID(),
        user_id: userId,
        name: '家人',
        phone_e164: '+886912000003',
        notify_after_meal: 0,
        created_at: FIXTURE_NOW,
      };
    case 'notifications':
      return {
        id: randomUUID(),
        user_id: userId,
        kind: 'meal',
        ref_type: 'meal',
        ref_id: randomUUID(),
        title: '標題',
        body: '內容',
        read_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'push_subscriptions':
      return {
        id: randomUUID(),
        user_id: userId,
        endpoint: `https://push.example.invalid/${randomHash()}`,
        p256dh: 'p256dh',
        auth: 'auth',
        last_ok_at: null,
        created_at: FIXTURE_NOW,
      };
    case 'jobs':
      return {
        id: randomUUID(),
        kind: 'stats',
        run_at: FIXTURE_NOW,
        payload: '{}',
        status: 'pending',
        attempts: 0,
        last_error: null,
        created_at: FIXTURE_NOW,
      };
    case 'audit_log':
      return {
        id: randomUUID(),
        actor_id: userId,
        action: 'test',
        target: 'user',
        detail: '{}',
        created_at: FIXTURE_NOW,
      };
    default:
      throw new Error(`no fixture for table ${table}`);
  }
}

/** Inserts one row, binding every value positionally. */
export function insertRow(
  sqlite: Database.Database,
  table: string,
  values: RowValues,
): Database.RunResult {
  const keys = Object.keys(values);
  const columns = keys.map(quoteIdent).join(', ');
  const placeholders = keys.map(() => '?').join(', ');
  const sql = `INSERT INTO ${quoteIdent(table)} (${columns}) VALUES (${placeholders})`;
  return sqlite.prepare(sql).run(...keys.map((key) => values[key] ?? null));
}

export interface InsertAttempt {
  ok: boolean;
  error?: Error;
}

/**
 * Tries one insert inside a savepoint, then rolls back either way so callers can
 * probe constraints without cleaning up.
 */
export function attemptInsert(
  sqlite: Database.Database,
  table: string,
  values: RowValues,
): InsertAttempt {
  sqlite.exec('SAVEPOINT attempt');
  try {
    insertRow(sqlite, table, values);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error as Error };
  } finally {
    sqlite.exec('ROLLBACK TO attempt');
    sqlite.exec('RELEASE attempt');
  }
}

export function sqliteErrorCode(error: Error): string | undefined {
  return (error as Error & { code?: string }).code;
}

export function all(sqlite: Database.Database, sql: string, ...params: SqlValue[]): DbRow[] {
  return sqlite.prepare(sql).all(...params) as DbRow[];
}

export function one(sqlite: Database.Database, sql: string, ...params: SqlValue[]): DbRow {
  const rows = all(sqlite, sql, ...params);
  const first = rows[0];
  if (first === undefined) throw new Error(`expected one row from: ${sql}`);
  return first;
}

export function num(value: unknown): number {
  if (typeof value !== 'number') throw new Error(`expected number, got ${typeof value}`);
  return value;
}

export function str(value: unknown): string {
  if (typeof value !== 'string') throw new Error(`expected string, got ${typeof value}`);
  return value;
}

export function maybeStr(value: unknown): string | null {
  return value === null ? null : str(value);
}

export function tableNames(sqlite: Database.Database): string[] {
  return all(
    sqlite,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).map((row) => str(row['name']));
}

export interface ColumnInfo {
  name: string;
  pk: number;
}

export function tableInfo(sqlite: Database.Database, table: string): ColumnInfo[] {
  return sqlite.pragma(`table_info(${table})`) as ColumnInfo[];
}

export function primaryKey(sqlite: Database.Database, table: string): string[] {
  return tableInfo(sqlite, table)
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => column.name);
}

export interface ForeignKeyRow {
  table: string;
  from: string;
  to: string | null;
  on_delete: string;
}

export function foreignKeys(sqlite: Database.Database, table: string): ForeignKeyRow[] {
  return sqlite.pragma(`foreign_key_list(${table})`) as ForeignKeyRow[];
}

export function createUser(sqlite: Database.Database, overrides: RowValues = {}): string {
  const id = typeof overrides['id'] === 'string' ? overrides['id'] : randomUUID();
  insertRow(sqlite, 'users', { ...validRow('users'), id, ...overrides });
  return id;
}

export function createUserWithProfile(
  sqlite: Database.Database,
  overrides: RowValues = {},
): string {
  const userId = createUser(sqlite, overrides);
  insertRow(sqlite, 'profiles', validRow('profiles', { userId }));
  return userId;
}

export function createTownWithSpot(sqlite: Database.Database): { townId: string; spotId: string } {
  const townId = randomUUID();
  const spotId = randomUUID();
  insertRow(sqlite, 'towns', validRow('towns', { townId }));
  insertRow(sqlite, 'town_spots', validRow('town_spots', { townId, spotId }));
  return { townId, spotId };
}

export function createPlace(
  sqlite: Database.Database,
  opts: { townId?: string; createdBy?: string } = {},
): string {
  const placeId = randomUUID();
  insertRow(sqlite, 'places', {
    ...validRow('places', { placeId }),
    town_id: opts.townId ?? null,
    created_by: opts.createdBy ?? null,
  });
  return placeId;
}

export function createMeal(
  sqlite: Database.Database,
  hostUserId: string,
  opts: { placeId?: string } = {},
): string {
  const mealId = fixtureIds.next();
  insertRow(sqlite, 'meals', {
    ...validRow('meals', { mealId, userId: hostUserId }),
    place_id: opts.placeId ?? null,
  });
  return mealId;
}

export function createMealMember(
  sqlite: Database.Database,
  mealId: string,
  userId: string,
  overrides: RowValues = {},
): string {
  const memberKey = `u:${userId}`;
  insertRow(sqlite, 'meal_members', {
    ...validRow('meal_members', { mealId, userId, memberKey }),
    ...overrides,
  });
  return memberKey;
}

export function createMealWithHost(
  sqlite: Database.Database,
  hostUserId: string,
  opts: { placeId?: string } = {},
): { mealId: string; memberKey: string } {
  const mealId = createMeal(sqlite, hostUserId, opts);
  const memberKey = createMealMember(sqlite, mealId, hostUserId, { role: 'host' });
  return { mealId, memberKey };
}

export function createConversationWithMessage(
  sqlite: Database.Database,
  opts: { kind?: 'dm' | 'meal'; mealId?: string; dmKey?: string } = {},
): { conversationId: string; messageId: string } {
  const conversationId = randomUUID();
  const messageId = randomUUID();
  insertRow(sqlite, 'conversations', {
    ...validRow('conversations', { conversationId }),
    kind: opts.kind ?? 'dm',
    meal_id: opts.mealId ?? null,
    dm_key: opts.dmKey ?? null,
  });
  insertRow(sqlite, 'messages', {
    ...validRow('messages', { conversationId }),
    id: messageId,
  });
  return { conversationId, messageId };
}

export interface SpecTable {
  name: string;
  items: string[];
  columns: string[];
  compositePk: string[] | null;
  enums: Array<{ column: string; values: string[] }>;
}

function matchingParen(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error(`unbalanced parentheses in spec: ${text.slice(open)}`);
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** Parses the table bullets of `.claude/spec/data-and-api.md` §1. */
export function parseSpecTables(): SpecTable[] {
  const spec = readFileSync(join(REPO_ROOT, '.claude/spec/data-and-api.md'), 'utf8');
  const start = spec.indexOf('## 1. Tables');
  const end = spec.indexOf('## 2.');
  if (start < 0 || end < 0) throw new Error('spec section 1 not found');
  const section = spec.slice(start, end);
  const tables: SpecTable[] = [];

  for (const line of section.split('\n')) {
    if (!line.startsWith('- ')) continue;
    const groupPattern = /`([a-z][a-z0-9_]*)`\s*\(/g;
    let match = groupPattern.exec(line);
    while (match !== null) {
      const table = match[1];
      if (table === undefined) throw new Error('table name missing');
      const open = match.index + match[0].length - 1;
      const close = matchingParen(line, open);
      const body = line.slice(open + 1, close);
      const items = splitTopLevel(body, ',');
      const columns: string[] = [];
      const enums: Array<{ column: string; values: string[] }> = [];
      let compositePk: string[] | null = null;

      for (const item of items) {
        if (/^(PK\(|UNIQUE\(|Partial\b|Index\b)/.test(item)) {
          const pkMatch = /^PK\(([^)]*)\)/.exec(item);
          if (pkMatch?.[1] !== undefined) {
            compositePk = splitTopLevel(pkMatch[1], ',');
          }
          continue;
        }
        const columnMatch = /^([a-z][a-z0-9_]*)/.exec(item);
        if (columnMatch?.[1] === undefined) continue;
        columns.push(columnMatch[1]);

        // Backticked fragments are values and formats, not enum tokens.
        const plain = item.replaceAll(/`[^`]*`/g, '');
        const enumMatch = /(?:^|\s)([a-z0-9_]+(?:\|[a-z0-9_]+)+)/.exec(plain);
        if (enumMatch?.[1] !== undefined) {
          const values = enumMatch[1].split('|');
          if (!values.every((value) => value === '0' || value === '1')) {
            enums.push({ column: columnMatch[1], values });
          }
        }
      }

      // `PK(a, b)` usually follows the parenthesised column list, not inside it.
      const rest = line.slice(close + 1);
      const nextGroup = /`[a-z][a-z0-9_]*`\s*\(/.exec(rest);
      const trailer = rest.slice(0, nextGroup?.index ?? rest.length);
      const trailingPk = /PK\(([^)]*)\)/.exec(trailer);
      if (trailingPk?.[1] !== undefined) {
        compositePk = splitTopLevel(trailingPk[1], ',');
      }

      tables.push({ name: table, items, columns, compositePk, enums });
      groupPattern.lastIndex = close + 1;
      match = groupPattern.exec(line);
    }
  }
  return tables;
}
