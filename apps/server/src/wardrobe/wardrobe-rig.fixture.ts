import {
  fixedClock,
  taipeiDay,
  xpToNext,
  type AccKey,
  type Clock,
  type ColourKey,
  type CuisineKey,
  type HatKey,
  type SpeciesKey,
} from '@bitemap/shared';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { PresenceStore } from '../presence/store';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { DEV_APP_SECRET, deriveAppKeys, type AppKeys } from '../secrets';
import { seedBase } from '../seed/base';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';

/** Monday 12:00 Taipei — weekday daytime so presence/privacy tests stay out of night mode. */
export const BASE_NOW = Date.parse('2026-12-07T12:00:00+08:00');

export interface WardrobeRig {
  makeDb(): DbHandle;
  closeAll(): void;
}

export function createWardrobeRig(): WardrobeRig {
  const handles: DbHandle[] = [];
  return {
    makeDb(): DbHandle {
      const h = createTestDb();
      seedBase(h);
      handles.push(h);
      return h;
    },
    closeAll(): void {
      for (const h of handles) {
        if (h.sqlite.open) h.close();
      }
      handles.length = 0;
    },
  };
}

/** Cumulative XP required to reach `level` (1-based), derived from `xpToNext`. */
export function xpForLevel(level: number): number {
  let total = 0;
  for (let k = 1; k < level; k += 1) {
    total += xpToNext(k);
  }
  return total;
}

export interface CapturedEvent {
  userId: string;
  event: ServerEvent;
}

export class CapturingEventHub extends EventHub {
  readonly captured: CapturedEvent[] = [];

  override publishToUser(userId: string, event: ServerEvent): string {
    this.captured.push({ userId, event });
    return super.publishToUser(userId, event);
  }

  clear(): void {
    this.captured.length = 0;
  }
}

export function grantBites(
  h: DbHandle,
  userId: string,
  amount: number,
  now: number = BASE_NOW,
): void {
  const ids = createRuntimeIds(fixedClock(now));
  const day = taipeiDay(now);
  h.sqlite.transaction(() => {
    h.sqlite
      .prepare(
        `INSERT INTO ledger (id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at)
         VALUES (?, ?, 'bites', ?, 'admin', 'fixture', ?, ?, 0, ?)`,
      )
      .run(ids.next(), userId, amount, ids.next(), day, now);
    h.sqlite
      .prepare('UPDATE profiles SET bites_balance = bites_balance + ? WHERE user_id = ?')
      .run(amount, userId);
  })();
}

export function grantXp(h: DbHandle, userId: string, amount: number, now: number = BASE_NOW): void {
  const ids = createRuntimeIds(fixedClock(now));
  const day = taipeiDay(now);
  h.sqlite.transaction(() => {
    h.sqlite
      .prepare(
        `INSERT INTO ledger (id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at)
         VALUES (?, ?, 'xp', ?, 'admin', 'fixture', ?, ?, 0, ?)`,
      )
      .run(ids.next(), userId, amount, ids.next(), day, now);
    h.sqlite
      .prepare('UPDATE profiles SET total_xp = total_xp + ? WHERE user_id = ?')
      .run(amount, userId);
  })();
}

let userSeq = 0;

export interface CreateWardrobeUserOpts {
  clock?: Clock;
  now?: number;
  bites?: number;
  xp?: number;
  level?: number;
  species?: SpeciesKey;
  colour?: ColourKey;
  hat?: HatKey | null;
  acc?: AccKey | null;
  displayName?: string;
}

export function createWardrobeUser(h: DbHandle, opts: CreateWardrobeUserOpts = {}): string {
  const now = opts.now ?? opts.clock?.now() ?? BASE_NOW;
  const clock = opts.clock ?? fixedClock(now);
  const ids = createRuntimeIds(clock);
  const id = ids.next();
  userSeq += 1;
  const phone = `+8869${String(20_000_000 + userSeq).slice(-8)}`;
  const species: SpeciesKey = opts.species ?? 'pig';
  const colour: ColourKey = opts.colour ?? 'orig';

  createUserWithProfile(h.sqlite, { id, phone_e164: phone, created_at: now });
  h.sqlite
    .prepare(
      `UPDATE profiles
          SET bites_balance = 0,
              total_xp = 0,
              species = ?,
              colour = ?,
              hat = ?,
              acc = ?,
              display_name = ?
        WHERE user_id = ?`,
    )
    .run(species, colour, opts.hat ?? null, opts.acc ?? null, opts.displayName ?? '測試使用者', id);

  // Onboarding species & colour are owned (`source = 'onboarding'`).
  for (const itemId of [`species:${species}`, `colour:${colour}`]) {
    h.sqlite
      .prepare(
        `INSERT OR IGNORE INTO user_items (user_id, item_id, source, acquired_at, created_at)
         VALUES (?, ?, 'onboarding', ?, ?)`,
      )
      .run(id, itemId, now, now);
  }

  if (opts.bites !== undefined && opts.bites !== 0) {
    grantBites(h, id, opts.bites, now);
  }
  const xpAmount = opts.xp ?? (opts.level !== undefined ? xpForLevel(opts.level) : 0);
  if (xpAmount !== 0) {
    grantXp(h, id, xpAmount, now);
  }

  return id;
}

export function grantOwnedItem(
  h: DbHandle,
  userId: string,
  itemId: string,
  source: 'onboarding' | 'purchase' | 'unlock' | 'reward' = 'unlock',
  now: number = BASE_NOW,
): void {
  h.sqlite
    .prepare(
      `INSERT OR IGNORE INTO user_items (user_id, item_id, source, acquired_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(userId, itemId, source, now, now);
}

let placeSeq = 0;

export function createPlace(
  h: DbHandle,
  cuisine: CuisineKey,
  opts: { name?: string; now?: number } = {},
): string {
  const now = opts.now ?? BASE_NOW;
  const ids = createRuntimeIds(fixedClock(now));
  const id = ids.next();
  placeSeq += 1;
  const name = opts.name ?? `${cuisine}店${placeSeq}`;
  h.sqlite
    .prepare(
      `INSERT INTO places (
         id, town_id, name, category, lat, lng, source, hours_source,
         status, search_name, search_initials, is_mock, updated_at, created_at
       ) VALUES (?, NULL, ?, ?, 24.957, 121.24, 'seed', 'none', 'active', ?, '', 0, ?, ?)`,
    )
    .run(id, name, cuisine, name, now, now);
  return id;
}

export function createVisit(
  h: DbHandle,
  opts: {
    userId: string;
    placeId: string;
    status: 'dwelling' | 'counted' | 'voided' | 'skipped';
    visitDay?: string;
    now?: number;
  },
): string {
  const now = opts.now ?? BASE_NOW;
  const ids = createRuntimeIds(fixedClock(now));
  const id = ids.next();
  const visitDay = opts.visitDay ?? taipeiDay(now);
  const countedAt = opts.status === 'counted' ? now : null;
  h.sqlite
    .prepare(
      `INSERT INTO visits (
         id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
         status, method, meal_id, comment, comment_at, comment_hidden, spoofed, is_mock, created_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, NULL, NULL, 0, 0, 0, ?)`,
    )
    .run(id, opts.userId, opts.placeId, visitDay, now, countedAt, opts.status, now);
  return id;
}

export function createDoneMeal(
  h: DbHandle,
  opts: {
    hostUserId: string;
    participants: Array<{ userId: string; arrived: boolean }>;
    state?: 'done' | 'decided' | 'cancelled';
    now?: number;
  },
): string {
  const now = opts.now ?? BASE_NOW;
  const ids = createRuntimeIds(fixedClock(now));
  const mealId = ids.next();
  const state = opts.state ?? 'done';
  h.sqlite
    .prepare(
      `INSERT INTO meals (
         id, host_user_id, title, meet_at, meet_lat, meet_lng, meet_label,
         mode, state, open_to_nearby, approval_required, women_only, same_school_only,
         capacity, deck_round, done_at, is_mock, updated_at, version, created_at
       ) VALUES (?, ?, '測試約飯', ?, 24.957, 121.24, '校門口', 'decide', ?, 0, 0, 0, 0, 5, 1, ?, 0, ?, 1, ?)`,
    )
    .run(mealId, opts.hostUserId, now, state, state === 'done' ? now : null, now, now);

  for (const p of opts.participants) {
    h.sqlite
      .prepare(
        `INSERT INTO meal_members (
           meal_id, member_key, user_id, guest_id, role, status, joined_at, arrived_at, created_at
         ) VALUES (?, ?, ?, NULL, ?, 'joined', ?, ?, ?)`,
      )
      .run(
        mealId,
        `u:${p.userId}`,
        p.userId,
        p.userId === opts.hostUserId ? 'host' : 'member',
        now,
        p.arrived ? now : null,
        now,
      );
  }
  return mealId;
}

export interface ProfileRow {
  bites_balance: number;
  total_xp: number;
  species: SpeciesKey;
  colour: ColourKey;
  hat: HatKey | null;
  acc: AccKey | null;
}

export function readProfile(h: DbHandle, userId: string): ProfileRow {
  const row = h.sqlite
    .prepare(
      'SELECT bites_balance, total_xp, species, colour, hat, acc FROM profiles WHERE user_id = ?',
    )
    .get(userId) as ProfileRow | undefined;
  if (row === undefined) throw new Error(`profile not found: ${userId}`);
  return row;
}

export interface UserItemRow {
  user_id: string;
  item_id: string;
  source: string;
  acquired_at: number;
  created_at: number;
}

export function readUserItems(h: DbHandle, userId: string): UserItemRow[] {
  return h.sqlite
    .prepare(
      `SELECT user_id, item_id, source, acquired_at, created_at
         FROM user_items
        WHERE user_id = ?
        ORDER BY item_id ASC`,
    )
    .all(userId) as UserItemRow[];
}

export interface RawLedgerRow {
  id: string;
  user_id: string;
  currency: 'bites' | 'xp';
  delta: number;
  reason: string;
  ref_type: string;
  ref_id: string;
  day: string;
  capped: number;
  created_at: number;
}

export function readLedgerRows(h: DbHandle, userId: string): RawLedgerRow[] {
  return h.sqlite
    .prepare(
      `SELECT id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at
         FROM ledger
        WHERE user_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as RawLedgerRow[];
}

export function createWardrobeCaller(
  h: DbHandle,
  opts: {
    userId: string | null;
    guest?: Context['guest'];
    clock?: Clock;
    hub?: EventHub;
    presence?: PresenceStore;
    keys?: AppKeys;
  },
) {
  const clock = opts.clock ?? fixedClock(BASE_NOW);
  const ctx: Context = {
    userId: opts.userId,
    guest: opts.guest ?? null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: opts.hub ?? new EventHub({ clock }),
    h,
    presence: opts.presence ?? new PresenceStore({ clock }),
    clock,
    keys: opts.keys ?? deriveAppKeys(DEV_APP_SECRET),
  };
  return appRouter.createCaller(ctx);
}
