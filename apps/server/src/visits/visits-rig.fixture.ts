import { destination, type Clock, type CuisineKey, type LatLng } from '@bitemap/shared';

import { createTestDb, type DbHandle } from '../db';
import type { PlaceStatus } from '../db/enums';
import { createUserWithProfile } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { PresenceStore } from '../presence/store';
import { seedItemCatalog } from '../seed/base';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { VisitService } from './service';

/** Origin near 中原大學 for local metre-offset fixtures. */
export const ORIGIN: LatLng = { lat: 24.957, lng: 121.24 };

/** Midday Taipei (Monday) so daytime rules hold by default. */
export const BASE_NOW = Date.parse('2026-12-07T12:00:00+08:00');

export interface MutableClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

export function createMutableClock(initial = BASE_NOW): MutableClock {
  let current = initial;
  return {
    now: () => current,
    set(ms: number) {
      current = ms;
    },
    advance(ms: number) {
      current += ms;
    },
  };
}

/** Deterministic PRNG (Mulberry32) for property tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Point offset from `origin` by `(eastM, northM)` metres using `destination()`. */
export function at(origin: LatLng, eastM: number, northM: number): LatLng {
  const dist = Math.hypot(eastM, northM);
  if (dist === 0) return { lat: origin.lat, lng: origin.lng };
  const bearing = ((((Math.atan2(eastM, northM) * 180) / Math.PI) % 360) + 360) % 360;
  return destination(origin, bearing, dist);
}

/** EventHub subclass that records every published event per user. */
export class CapturingEventHub extends EventHub {
  private readonly captured = new Map<string, ServerEvent[]>();

  override publishToUser(userId: string, event: ServerEvent): string {
    let list = this.captured.get(userId);
    if (list === undefined) {
      list = [];
      this.captured.set(userId, list);
    }
    list.push(event);
    return super.publishToUser(userId, event);
  }

  eventsFor(userId: string): readonly ServerEvent[] {
    return this.captured.get(userId) ?? [];
  }

  allEvents(): ReadonlyMap<string, readonly ServerEvent[]> {
    return this.captured;
  }

  clear(userId?: string): void {
    if (userId === undefined) {
      this.captured.clear();
    } else {
      this.captured.delete(userId);
    }
  }
}

export interface RawVisitRow {
  id: string;
  user_id: string;
  place_id: string;
  visit_day: string;
  arrived_at: number;
  pressed_at: number | null;
  counted_at: number | null;
  status: 'dwelling' | 'counted' | 'voided' | 'skipped';
  method: 'auto' | 'manual' | null;
  meal_id: string | null;
  comment: string | null;
  comment_at: number | null;
  comment_hidden: number;
  spoofed: number;
  is_mock: number;
  created_at: number;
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

export interface CreatedPlace {
  id: string;
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
}

export interface CreatePlaceOpts {
  name?: string;
  category?: CuisineKey;
  eastM?: number;
  northM?: number;
  createdBy?: string | null;
  status?: PlaceStatus;
  isMock?: boolean;
}

export interface VisitsRig {
  h: DbHandle;
  clock: MutableClock;
  hub: CapturingEventHub;
  service: VisitService;
  nextId(): string;
  createUser(opts?: { clockSpeed?: 1 | 16 }): string;
  createPlace(opts?: CreatePlaceOpts): CreatedPlace;
  readVisits(userId?: string): RawVisitRow[];
  readLedger(userId: string): RawLedgerRow[];
  readCaches(userId: string): { bitesBalance: number; totalXp: number };
  eventsFor(userId: string): readonly ServerEvent[];
  clearEvents(userId?: string): void;
  close(): void;
}

let userSeq = 0;
let placeSeq = 0;

export function createVisitsRig(initialNow = BASE_NOW): VisitsRig {
  const h = createTestDb();
  // Stamp effects grant wardrobe unlocks; user_items FKs need the catalog.
  seedItemCatalog(h);
  const clock = createMutableClock(initialNow);
  const hub = new CapturingEventHub({ clock });
  const ids = createRuntimeIds(clock);
  const service = new VisitService({ h, hub, clock });

  return {
    h,
    clock,
    hub,
    service,
    nextId: () => ids.next(),

    createUser(opts = {}): string {
      const id = ids.next();
      userSeq += 1;
      const phone = `+8869${String(20_000_000 + userSeq).slice(-8)}`;
      createUserWithProfile(h.sqlite, { id, phone_e164: phone });
      h.sqlite
        .prepare(
          'UPDATE profiles SET bites_balance = 0, total_xp = 0, clock_speed = ? WHERE user_id = ?',
        )
        .run(opts.clockSpeed ?? 1, id);
      return id;
    },

    createPlace(opts = {}): CreatedPlace {
      const id = ids.next();
      placeSeq += 1;
      const name = opts.name ?? `測試店家${placeSeq}`;
      const category: CuisineKey = opts.category ?? 'ramen';
      const pos = at(ORIGIN, opts.eastM ?? 0, opts.northM ?? 0);
      const createdBy = opts.createdBy ?? null;
      const source = createdBy !== null ? 'user' : 'mock';
      const status: PlaceStatus = opts.status ?? 'active';
      const isMock = opts.isMock ?? createdBy === null;
      const now = clock.now();
      h.sqlite
        .prepare(
          `INSERT INTO places (
            id, town_id, name, category, lat, lng, source, created_by,
            hours_source, status, search_name, search_initials, is_mock,
            updated_at, created_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'none', ?, ?, '', ?, ?, ?)`,
        )
        .run(
          id,
          name,
          category,
          pos.lat,
          pos.lng,
          source,
          createdBy,
          status,
          name.toLowerCase(),
          isMock ? 1 : 0,
          now,
          now,
        );
      return { id, name, category, lat: pos.lat, lng: pos.lng };
    },

    readVisits(userId?: string): RawVisitRow[] {
      if (userId === undefined) {
        return h.sqlite
          .prepare('SELECT * FROM visits ORDER BY created_at ASC, id ASC')
          .all() as RawVisitRow[];
      }
      return h.sqlite
        .prepare('SELECT * FROM visits WHERE user_id = ? ORDER BY created_at ASC, id ASC')
        .all(userId) as RawVisitRow[];
    },

    readLedger(userId: string): RawLedgerRow[] {
      return h.sqlite
        .prepare(
          `SELECT id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at
             FROM ledger
            WHERE user_id = ?
            ORDER BY created_at ASC, id ASC`,
        )
        .all(userId) as RawLedgerRow[];
    },

    readCaches(userId: string): { bitesBalance: number; totalXp: number } {
      const row = h.sqlite
        .prepare('SELECT bites_balance, total_xp FROM profiles WHERE user_id = ?')
        .get(userId) as { bites_balance: number; total_xp: number } | undefined;
      if (row === undefined) throw new Error(`profile not found: ${userId}`);
      return { bitesBalance: row.bites_balance, totalXp: row.total_xp };
    },

    eventsFor(userId: string): readonly ServerEvent[] {
      return hub.eventsFor(userId);
    },

    clearEvents(userId?: string): void {
      hub.clear(userId);
    },

    close(): void {
      if (h.sqlite.open) h.close();
    },
  };
}

export function createStampsCaller(
  rig: VisitsRig,
  opts: {
    userId: string | null;
    presence?: PresenceStore;
  },
) {
  const ctx: Context = {
    userId: opts.userId,
    guest: null,
    ip: '127.0.0.1',
    req: { log: { debug: () => {} } } as unknown as Context['req'],
    res: {} as Context['res'],
    hub: rig.hub,
    h: rig.h,
    presence: opts.presence ?? new PresenceStore({ clock: rig.clock }),
    clock: rig.clock,
    visits: rig.service,
  };
  return appRouter.createCaller(ctx);
}
