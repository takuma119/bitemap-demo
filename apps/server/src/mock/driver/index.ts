/**
 * In-process mock world driver (`rules.md` §20.3, WP3.9): the map strangers
 * move deterministically, hold 想約飯 intents, and react to waves, DMs and
 * friend requests through the same tRPC procedures real users call. Pending
 * reactions live in the `jobs` table (`kind = 'mock.react'`) so restarts never
 * duplicate an effect.
 */
import {
  CUISINES,
  HOME_ZONE_RADIUS_M,
  HOUR_MS,
  INTENT_LAST_END_MIN,
  INTENT_MAX_SEATS,
  INTENT_MIN_SEATS,
  MOCK_ACTIVE_INTENTS_MAX,
  MOCK_ACTIVE_INTENTS_MIN,
  MOCK_DM_REPLY_MAX_MS,
  MOCK_DM_REPLY_MIN_MS,
  MOCK_DRIVER_SEED,
  MOCK_FIX_INTERVAL_MS,
  MOCK_FRIEND_ACCEPT_MAX_MS,
  MOCK_FRIEND_ACCEPT_MIN_MS,
  MOCK_INTENT_FOODS_BY_SLOT,
  MOCK_INTENT_LEAD_MAX_MS,
  MOCK_INTENT_LEAD_MIN_MS,
  MOCK_MOVE_END_HOUR,
  MOCK_MOVE_START_HOUR,
  MOCK_STRANGER_EXTRA_LINES,
  MOCK_TICK_MS,
  MOCK_WAVE_MAX_MS,
  MOCK_WAVE_MIN_MS,
  STRANGER_DELAY_MS,
  haversineM,
  intentUntilOptions,
  mulberry32,
  taipeiDayStart,
  taipeiMinute,
  type Clock,
  type FoodKey,
  type MockIntentSlot,
} from '@bitemap/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { readFileSync } from 'node:fs';

import type { DbHandle } from '../../db';
import { intents, jobs, mockPersonas, places, profiles, towns } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import type { JobRunner } from '../../jobs/runner';
import { slotForMinute } from '../../places/browse';
import type { PresenceStore } from '../../presence/store';
import type { EventHub } from '../../realtime/hub';
import type { RoutingProvider } from '../../routing/provider';
import { resolveSeedFile } from '../../seed/paths';
import type { deriveAppKeys } from '../../secrets';
import { dmKey } from '../../social/relations';
import type { Context } from '../../trpc/context';
import { appRouter } from '../../trpc/root';
import type { VisitService } from '../../visits/service';
import {
  DEMO_MEAL_CHAT_DELAY_MS,
  MEAL_DELAY_RANGES,
  executeMealJob,
  scanMealTriggers,
  type MealReactPayload,
} from './meal-reactions';
import { MealWalkRunner } from './meal-walks';
import {
  buildItinerary,
  hashString,
  isStageDemoPinnedGhost,
  mixSeed,
  positionIn,
  stageDemoGhostPosition,
  walkWindow,
  type Itinerary,
  type PlacePoint,
  type Point,
} from './movement';
import { topUpOpenTables } from './open-tables';

export interface MockDriverOptions {
  h: DbHandle;
  clock: Clock;
  hub: EventHub;
  presence: PresenceStore;
  keys: ReturnType<typeof deriveAppKeys>;
  jobs?: JobRunner;
  visits?: VisitService;
  routing?: RoutingProvider;
  mockWorld: boolean;
  /**
   * Stage-demo scenario (`DEMO_SCENARIO`): the featured ghost
   * (handle `danbing`) stays pinned near 校門口 with her seeded ramen
   * intent, day and night. Defaults to the process env.
   */
  demoScenario?: boolean;
  /** Defaults to `MOCK_DRIVER_SEED`. */
  seed?: number;
  /** Optional logger; the driver never logs coordinates or phone numbers. */
  log?: { warn(obj: object, msg: string): void };
}

export interface MockDriver {
  /** True after `start()` while the mock world is on. */
  readonly running: boolean;
  /** Backfills past fixes, then ticks every `MOCK_TICK_MS` (unref'd). */
  start(): void;
  /** Clears the interval; idempotent. */
  stop(): void;
  /** One step at `clock.now()`. */
  tick(): Promise<void>;
}

interface PersonaRow {
  userId: string;
  kind: 'friend' | 'stranger' | 'history';
  habits: Record<string, unknown>;
  homeLat: number;
  homeLng: number;
}

interface StrangerPersona {
  userId: string;
  homeLat: number;
  homeLng: number;
  paceMps: number;
  habits: Record<string, unknown>;
}

interface StaticWorld {
  personas: PersonaRow[];
  strangers: StrangerPersona[];
  places: PlacePoint[];
  vertices: Point[];
  centre: Point;
  radiusM: number;
  /** The stage-demo featured ghost's user id (handle `danbing`), or null. */
  featuredGhostUserId: string | null;
}

interface StreetsFile {
  ways: Array<{ coords: Array<[number, number]> }>;
}

const STREETS_PATH = resolveSeedFile('streets.json');

const INTENT_START_MIN = MOCK_MOVE_START_HOUR * 60;
const INTENT_LAST_CREATE_MIN = INTENT_LAST_END_MIN;

interface BasePayload {
  key: string;
  clockSpeed: 1 | 16;
  personaId: string;
}

interface WavePayload extends BasePayload {
  kind: 'wave';
  requestId: string;
  foodKey: string | null;
}

interface DmPayload extends BasePayload {
  kind: 'friendDm' | 'strangerDm';
  conversationId: string;
}

interface FriendRequestPayload extends BasePayload {
  kind: 'friendRequest';
  requestId: string;
}

type ReactPayload = WavePayload | DmPayload | FriendRequestPayload | MealReactPayload;

type DbRow = Record<string, unknown>;

function textOf(row: DbRow, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function numberOf(row: DbRow, key: string): number {
  const value = row[key];
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clockSpeedOf(row: DbRow, key: string): 1 | 16 {
  return numberOf(row, key) === 16 ? 16 : 1;
}

function paceOf(habits: Record<string, unknown>): number {
  const pace = habits['paceMps'];
  return typeof pace === 'number' && Number.isFinite(pace) ? pace : 1;
}

function isDaytime(now: number): boolean {
  const minute = taipeiMinute(now);
  return minute >= MOCK_MOVE_START_HOUR * 60 && minute < MOCK_MOVE_END_HOUR * 60;
}

function foodLabel(foodKey: string | null): string | null {
  if (foodKey === null) return null;
  return CUISINES.find((cuisine) => cuisine.key === foodKey)?.zh ?? null;
}

/** Demo scenario switch (`DEMO_SCENARIO=on`); overridable for tests. */
export function isDemoScenario(override?: boolean): boolean {
  return override ?? process.env.DEMO_SCENARIO === 'on';
}

/** The demo stranger whose wave accept + reply are fast-tracked (B5). */
export const DEMO_DANBING_NAME = '害羞的蛋餅';
/** Deterministic demo wave delay: 2.5 s from the request's `created_at`. */
export const DEMO_WAVE_DELAY_MS = 2_500;
/** The exact demo reply 害羞的蛋餅 sends right after accepting (B5). */
export const DEMO_WAVE_REPLY = '好呀！我也想吃拉麵～校門口見！';

/** Deterministic delay drawn from the seeded RNG for one trigger key. */
function delayFor(seed: number, payload: ReactPayload): number {
  const range: Record<ReactPayload['kind'], readonly [number, number]> = {
    wave: [MOCK_WAVE_MIN_MS, MOCK_WAVE_MAX_MS],
    friendDm: [MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS],
    strangerDm: [MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS],
    friendRequest: [MOCK_FRIEND_ACCEPT_MIN_MS, MOCK_FRIEND_ACCEPT_MAX_MS],
    ...MEAL_DELAY_RANGES,
  };
  const [min, max] = range[payload.kind];
  const rng = mulberry32(mixSeed(seed, hashString(payload.key), 0x72656163));
  const raw = min + rng() * (max - min);
  return Math.round(raw / payload.clockSpeed);
}

const WAVE_REPLIES: ReadonlyArray<(food: string | null) => string> = [
  (food) => (food === null ? '好呀！一起去吃～' : `好呀！我也想吃${food}～`),
  (food) => (food === null ? '走吧走吧！' : `${food}好啊，走吧！`),
  (food) => (food === null ? '可以啊，我正好餓了！' : `可以啊，我正好想吃${food}！`),
  (food) => (food === null ? '沒問題，一起吃吧！' : `沒問題，一起吃${food}吧！`),
];

const FRIEND_DM_REPLIES = [
  '哈哈好啊！',
  '我等等回你～',
  '聽起來不錯！',
  '好呀，一起去！',
  '我也在想晚餐吃什麼～',
  '走走走！',
] as const;

const STRANGER_EXTRA_REPLIES = ['好啊！', '那就這麼說定囉～', '嗯嗯，到時見！'] as const;

function pickLine(pool: readonly string[], key: string): string {
  return pool[hashString(key) % pool.length] ?? pool[0] ?? '';
}

/** Creates the in-process mock-world driver. */
export function createMockDriver(options: MockDriverOptions): MockDriver {
  const {
    h,
    clock,
    hub,
    presence,
    keys,
    jobs: jobRunner,
    visits,
    routing,
    mockWorld,
    log,
  } = options;
  const demoScenario = options.demoScenario ?? process.env.DEMO_SCENARIO === 'on';
  const seed = options.seed ?? MOCK_DRIVER_SEED;

  let running = false;
  let ticking = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let staticWorld: StaticWorld | null = null;
  const lastFixAt = new Map<string, number>();
  const itineraries = new Map<string, Itinerary>();
  const mealWalks = new MealWalkRunner();

  function loadWorld(): StaticWorld {
    if (staticWorld !== null) return staticWorld;
    const personaRows = h.db
      .select({
        userId: mockPersonas.userId,
        kind: mockPersonas.kind,
        habits: mockPersonas.habits,
        homeLat: mockPersonas.homeLat,
        homeLng: mockPersonas.homeLng,
      })
      .from(mockPersonas)
      .all();
    const personas: PersonaRow[] = personaRows.map((row) => ({
      userId: row.userId,
      kind: row.kind,
      habits: row.habits,
      homeLat: row.homeLat,
      homeLng: row.homeLng,
    }));
    const strangerRows = personas.filter((persona) => persona.kind === 'stranger');
    const placeRows = h.db
      .select({ id: places.id, lat: places.lat, lng: places.lng })
      .from(places)
      .all();
    const town = h.db
      .select({
        centerLat: towns.centerLat,
        centerLng: towns.centerLng,
        radiusM: towns.radiusM,
      })
      .from(towns)
      .get();
    const streets = JSON.parse(readFileSync(STREETS_PATH, 'utf8')) as StreetsFile;
    const vertices: Point[] = [];
    for (const way of streets.ways) {
      for (const [lat, lng] of way.coords) vertices.push({ lat, lng });
    }
    const featuredGhostUserId = demoScenario
      ? (h.db
          .select({ userId: profiles.userId })
          .from(profiles)
          .where(eq(profiles.handle, 'danbing'))
          .get()?.userId ?? null)
      : null;
    staticWorld = {
      personas,
      featuredGhostUserId,
      strangers: strangerRows.map((persona) => ({
        userId: persona.userId,
        homeLat: persona.homeLat,
        homeLng: persona.homeLng,
        paceMps: paceOf(persona.habits),
        habits: persona.habits,
      })),
      places: placeRows,
      vertices,
      centre: { lat: town?.centerLat ?? 0, lng: town?.centerLng ?? 0 },
      radiusM: town?.radiusM ?? 0,
    };
    return staticWorld;
  }

  function positionFor(persona: StrangerPersona, t: number): Point | null {
    const world = loadWorld();
    // Stage-demo: the featured ghost never walks and never sleeps — she
    // stays pinned near 校門口 at any hour (the engine mirrors this).
    const pinned = stageDemoGhostPosition(persona.userId, world.featuredGhostUserId, demoScenario);
    if (pinned !== null) return pinned;
    if (world.centre.lat === 0 && world.centre.lng === 0) return null;
    const dayStart = taipeiDayStart(t);
    const window = walkWindow(dayStart);
    if (t < window.start || t >= window.end) return null;
    const key = `${persona.userId}:${dayStart}`;
    let itinerary = itineraries.get(key);
    if (itinerary === undefined) {
      itinerary = buildItinerary({
        persona,
        places: world.places,
        vertices: world.vertices,
        centre: world.centre,
        radiusM: world.radiusM,
        seed,
        dayStart,
      });
      itineraries.set(key, itinerary);
      if (itineraries.size > 512) itineraries.clear();
    }
    return positionIn(itinerary, t);
  }

  function recordFix(persona: StrangerPersona, at: number): void {
    const position = positionFor(persona, at);
    if (position === null) return;
    presence.record(
      persona.userId,
      {
        lat: position.lat,
        lng: position.lng,
        accuracy: 10,
        heading: null,
        speed: null,
        at,
        spoofed: false,
      },
      at,
    );
    lastFixAt.set(persona.userId, at);
  }

  function advanceMovement(now: number): void {
    const world = loadWorld();
    const daytime = isDaytime(now);
    for (const persona of world.strangers) {
      // At night only the pinned stage-demo ghost keeps recording fixes.
      if (
        !daytime &&
        !isStageDemoPinnedGhost(persona.userId, world.featuredGhostUserId, demoScenario)
      ) {
        continue;
      }
      if (mealWalks.isWalking(persona.userId)) continue;
      const previous = lastFixAt.get(persona.userId);
      if (previous !== undefined && now - previous < MOCK_FIX_INTERVAL_MS) continue;
      recordFix(persona, now);
    }
  }

  function backfill(now: number): void {
    const at = now - STRANGER_DELAY_MS - 1_000;
    const world = loadWorld();
    for (const persona of world.strangers) recordFix(persona, at);
  }

  function intentTarget(now: number): number {
    const rng = mulberry32(mixSeed(seed, Math.floor(now / HOUR_MS), 0x696e7465));
    return (
      MOCK_ACTIVE_INTENTS_MIN +
      Math.floor(rng() * (MOCK_ACTIVE_INTENTS_MAX - MOCK_ACTIVE_INTENTS_MIN + 1))
    );
  }

  function chooseUntil(now: number, rng: () => number): number | null {
    const options = intentUntilOptions(now);
    if (options.length === 0) return null;
    const low = now + MOCK_INTENT_LEAD_MIN_MS;
    const high = now + MOCK_INTENT_LEAD_MAX_MS;
    const desired = low + rng() * (high - low);
    let best: number | null = null;
    for (const option of options) {
      if (option < low || option > high) continue;
      if (best === null || Math.abs(option - desired) < Math.abs(best - desired)) best = option;
    }
    return best;
  }

  function chooseFood(
    habits: Record<string, unknown>,
    slot: MockIntentSlot,
    rng: () => number,
  ): FoodKey {
    const allowed: readonly string[] = MOCK_INTENT_FOODS_BY_SLOT[slot];
    const rawWeights = habits['cuisineWeights'];
    const weights: Record<string, unknown> =
      typeof rawWeights === 'object' && rawWeights !== null
        ? (rawWeights as Record<string, unknown>)
        : {};
    const weighted = allowed.filter((food) => {
      const weight = weights[food];
      return typeof weight === 'number' && weight > 0;
    });
    if (weighted.length === 0) {
      const index = Math.min(allowed.length - 1, Math.floor(rng() * allowed.length));
      return (allowed[index] ?? 'snack') as FoodKey;
    }
    const total = weighted.reduce((sum, food) => {
      const weight = weights[food];
      return sum + (typeof weight === 'number' ? weight : 0);
    }, 0);
    let roll = rng() * total;
    for (const food of weighted) {
      const weight = weights[food];
      roll -= typeof weight === 'number' ? weight : 0;
      if (roll <= 0) return food as FoodKey;
    }
    return (weighted[weighted.length - 1] ?? 'snack') as FoodKey;
  }

  function visibleFirst(persona: StrangerPersona, now: number): boolean {
    const position = positionFor(persona, now);
    if (position === null) return false;
    // Keep intents on visible ghosts when we can without changing the §20.3
    // bounds: the engine hides a subject inside its 300 m home zone (§3.4).
    return (
      haversineM(position, { lat: persona.homeLat, lng: persona.homeLng }) > HOME_ZONE_RADIUS_M
    );
  }

  async function topUpIntents(now: number): Promise<void> {
    const minute = taipeiMinute(now);
    if (minute < INTENT_START_MIN || minute > INTENT_LAST_CREATE_MIN) return;
    const world = loadWorld();
    const active = new Set(
      h.db
        .select({ userId: intents.userId })
        .from(intents)
        .where(and(isNull(intents.endedAt), gt(intents.untilAt, now)))
        .all()
        .map((row) => row.userId),
    );
    let count = 0;
    const candidates: StrangerPersona[] = [];
    for (const persona of world.strangers) {
      if (active.has(persona.userId)) count += 1;
      // The stage-demo ghost keeps her seeded ramen intent; never re-roll it.
      else if (!isStageDemoPinnedGhost(persona.userId, world.featuredGhostUserId, demoScenario)) {
        candidates.push(persona);
      }
    }
    const target = intentTarget(now);
    if (count >= target) return;
    candidates.sort((a, b) => {
      const aVisible = visibleFirst(a, now) ? 0 : 1;
      const bVisible = visibleFirst(b, now) ? 0 : 1;
      return aVisible - bVisible || (a.userId < b.userId ? -1 : 1);
    });
    for (const persona of candidates) {
      if (count >= target) break;
      const rng = mulberry32(mixSeed(seed, hashString(persona.userId), Math.floor(now / HOUR_MS)));
      const untilAt = chooseUntil(now, rng);
      if (untilAt === null) break;
      const slot: MockIntentSlot = slotForMinute(minute).slot;
      const foodKey = chooseFood(persona.habits, slot, rng);
      const seats =
        INTENT_MIN_SEATS + Math.floor(rng() * (INTENT_MAX_SEATS - INTENT_MIN_SEATS + 1));
      try {
        await callerFor(persona.userId).intents.upsert({
          foodKey,
          untilAt,
          seats,
          audience: 'nearby',
        });
        count += 1;
      } catch {
        // The persona may already hold an intent or the grid moved; skip it.
      }
    }
  }

  function callerFor(personaId: string) {
    const ctx: Context = {
      userId: personaId,
      guest: null,
      ip: '127.0.0.1',
      req: {} as Context['req'],
      res: {} as Context['res'],
      hub,
      h,
      presence,
      clock,
      keys,
      jobs: jobRunner,
      visits,
      mockWorld,
      demoScenario,
    };
    return appRouter.createCaller(ctx);
  }

  function hasKey(key: string): boolean {
    const found = h.sqlite
      .prepare(
        `SELECT 1 AS one FROM jobs
          WHERE kind = 'mock.react' AND json_extract(payload, '$.key') = ?
          LIMIT 1`,
      )
      .get(key);
    return found !== undefined;
  }

  function hasPendingConversation(conversationId: string): boolean {
    const found = h.sqlite
      .prepare(
        `SELECT 1 AS one FROM jobs
          WHERE kind = 'mock.react' AND status = 'pending'
            AND json_extract(payload, '$.conversationId') = ?
          LIMIT 1`,
      )
      .get(conversationId);
    return found !== undefined;
  }

  function personaDisplayName(personaId: string): string | null {
    const row = h.sqlite
      .prepare('SELECT display_name AS name FROM profiles WHERE user_id = ?')
      .get(personaId) as { name: string } | undefined;
    return row?.name ?? null;
  }

  function isDemoDanbing(personaId: string): boolean {
    return isDemoScenario() && personaDisplayName(personaId) === DEMO_DANBING_NAME;
  }

  /** Demo delays replace the seeded jitter wholesale (B5/B6, unscaled). */
  function demoDelayFor(payload: ReactPayload): number | null {
    if (!isDemoScenario()) return null;
    if (payload.kind === 'wave' && isDemoDanbing(payload.personaId)) return DEMO_WAVE_DELAY_MS;
    if (payload.kind === 'mealChat' && payload.prompt !== undefined) {
      return DEMO_MEAL_CHAT_DELAY_MS;
    }
    return null;
  }

  function enqueue(payload: ReactPayload, triggerAt: number): void {
    if (hasKey(payload.key)) return;
    const now = clock.now();
    h.db
      .insert(jobs)
      .values({
        id: createRuntimeIds(clock).next(),
        kind: 'mock.react',
        runAt: triggerAt + (demoDelayFor(payload) ?? delayFor(seed, payload)),
        payload,
        status: 'pending',
        attempts: 0,
        lastError: null,
        createdAt: now,
      })
      .run();
  }

  function scanWaveTriggers(): void {
    const rows = h.sqlite
      .prepare(
        `SELECT r.id AS id, r.to_user_id AS to_user_id, r.created_at AS created_at,
                p.clock_speed AS clock_speed, i.food_key AS food_key
           FROM message_requests r
           JOIN users tu ON tu.id = r.to_user_id AND tu.is_mock = 1
           JOIN mock_personas mp ON mp.user_id = r.to_user_id AND mp.kind = 'stranger'
           JOIN users su ON su.id = r.from_user_id AND su.is_mock = 0
           JOIN profiles p ON p.user_id = r.from_user_id AND p.mock_visible = 1
           LEFT JOIN intents i ON i.id = r.intent_id
          WHERE r.status = 'pending'`,
      )
      .all() as DbRow[];
    for (const row of rows) {
      const id = textOf(row, 'id');
      const food = row['food_key'];
      enqueue(
        {
          kind: 'wave',
          key: `wave:${id}`,
          requestId: id,
          personaId: textOf(row, 'to_user_id'),
          foodKey: typeof food === 'string' ? food : null,
          clockSpeed: clockSpeedOf(row, 'clock_speed'),
        },
        numberOf(row, 'created_at'),
      );
    }
  }

  function scanDmTriggers(): void {
    const conversations = h.sqlite
      .prepare(
        `SELECT c.id AS conversation_id, pu.id AS peer_id, mp.kind AS peer_kind
           FROM conversations c
           JOIN conversation_members cm
             ON cm.conversation_id = c.id AND cm.left_at IS NULL
           JOIN users pu ON cm.member_key = ('u:' || pu.id) AND pu.is_mock = 1
           JOIN mock_personas mp ON mp.user_id = pu.id
          WHERE c.kind = 'dm'`,
      )
      .all() as DbRow[];
    const seen = new Set<string>();
    const aggregate = h.sqlite.prepare(
      `SELECT su.is_mock AS sender_mock,
              MAX(m.created_at) AS last_at,
              COUNT(*) AS count,
              MAX(p.clock_speed) AS clock_speed,
              MAX(p.mock_visible) AS mock_visible
         FROM messages m
         JOIN users su ON m.sender_key = ('u:' || su.id)
         LEFT JOIN profiles p ON p.user_id = su.id
        WHERE m.conversation_id = ?
        GROUP BY su.is_mock`,
    );
    for (const row of conversations) {
      const conversationId = textOf(row, 'conversation_id');
      if (seen.has(conversationId)) continue;
      seen.add(conversationId);
      const aggregates = aggregate.all(conversationId) as DbRow[];
      let lastUserAt: number | null = null;
      let lastMockAt: number | null = null;
      let mockCount = 0;
      let clockSpeed: 1 | 16 = 1;
      let mockVisible = 1;
      for (const entry of aggregates) {
        if (numberOf(entry, 'sender_mock') === 1) {
          lastMockAt = numberOf(entry, 'last_at');
          mockCount = numberOf(entry, 'count');
        } else {
          lastUserAt = numberOf(entry, 'last_at');
          clockSpeed = clockSpeedOf(entry, 'clock_speed');
          mockVisible = numberOf(entry, 'mock_visible');
        }
      }
      if (mockVisible === 0 || lastUserAt === null) continue;
      const personaId = textOf(row, 'peer_id');
      if (textOf(row, 'peer_kind') === 'friend') {
        if (lastMockAt !== null && lastUserAt < lastMockAt) continue;
        if (hasPendingConversation(conversationId)) continue;
        enqueue(
          {
            kind: 'friendDm',
            key: `dm:${conversationId}:${lastUserAt}`,
            conversationId,
            personaId,
            clockSpeed,
          },
          lastUserAt,
        );
      } else {
        // Only a user line after the wave reply may pull the one extra line;
        // the request body copied into the DM is older than that reply.
        if (lastMockAt === null || lastUserAt < lastMockAt) continue;
        if (mockCount > MOCK_STRANGER_EXTRA_LINES) continue;
        if (hasPendingConversation(conversationId)) continue;
        enqueue(
          {
            kind: 'strangerDm',
            key: `dm-extra:${conversationId}`,
            conversationId,
            personaId,
            clockSpeed,
          },
          lastUserAt,
        );
      }
    }
  }

  function scanFriendRequestTriggers(): void {
    const rows = h.sqlite
      .prepare(
        `SELECT fr.id AS id, fr.from_user_id AS from_user_id, fr.to_user_id AS to_user_id,
                fr.created_at AS created_at, p.clock_speed AS clock_speed
           FROM friend_requests fr
           JOIN users tu ON tu.id = fr.to_user_id AND tu.is_mock = 1
           JOIN mock_personas mp ON mp.user_id = fr.to_user_id
           JOIN users su ON su.id = fr.from_user_id AND su.is_mock = 0
           JOIN profiles p ON p.user_id = fr.from_user_id AND p.mock_visible = 1
          WHERE fr.status = 'pending'`,
      )
      .all() as DbRow[];
    for (const row of rows) {
      const id = textOf(row, 'id');
      const fromUserId = textOf(row, 'from_user_id');
      const personaId = textOf(row, 'to_user_id');
      if (!friendRequestEligible(fromUserId, personaId)) continue;
      enqueue(
        {
          kind: 'friendRequest',
          key: `friend:${id}`,
          requestId: id,
          personaId,
          clockSpeed: clockSpeedOf(row, 'clock_speed'),
        },
        numberOf(row, 'created_at'),
      );
    }
  }

  function friendRequestEligible(fromUserId: string, personaId: string): boolean {
    const persona = loadWorld().personas.find((candidate) => candidate.userId === personaId);
    if (persona === undefined) return false;
    if (persona.kind === 'friend') return true;
    const dm = h.sqlite
      .prepare('SELECT 1 AS one FROM conversations WHERE dm_key = ? LIMIT 1')
      .get(dmKey(fromUserId, personaId));
    return dm !== undefined;
  }

  function scanTriggers(): void {
    scanWaveTriggers();
    scanDmTriggers();
    scanFriendRequestTriggers();
    scanMealTriggers({ h, now: clock.now(), enqueue });
  }

  function markJob(id: string, status: 'done' | 'failed', error?: unknown): void {
    const message =
      status === 'failed'
        ? error instanceof Error
          ? error.message
          : 'mock.reaction.failed'
        : null;
    h.sqlite
      .prepare(
        `UPDATE jobs
            SET status = ?, attempts = attempts + ?, last_error = ?
          WHERE id = ?`,
      )
      .run(status, status === 'failed' ? 1 : 0, message, id);
  }

  async function executeJob(payload: ReactPayload): Promise<void> {
    if (
      payload.kind === 'mealJoin' ||
      payload.kind === 'tableApprove' ||
      payload.kind === 'mealDeck' ||
      payload.kind === 'mealChat'
    ) {
      await executeMealJob(payload, { h, clock, keys, callerFor });
      return;
    }
    const caller = callerFor(payload.personaId);
    if (payload.kind === 'wave') {
      const row = h.sqlite
        .prepare('SELECT status FROM message_requests WHERE id = ?')
        .get(payload.requestId) as DbRow | undefined;
      if (row === undefined || textOf(row, 'status') !== 'pending') return;
      const { conversationId } = await caller.requests.accept({ id: payload.requestId });
      const food = foodLabel(payload.foodKey);
      const body = isDemoDanbing(payload.personaId)
        ? DEMO_WAVE_REPLY
        : (WAVE_REPLIES[hashString(payload.key) % WAVE_REPLIES.length]?.(food) ??
          '好呀！一起去吃～');
      await caller.conversations.send({
        conversationId,
        body,
        clientId: createRuntimeIds(clock).next(),
      });
      return;
    }
    if (payload.kind === 'friendDm') {
      await caller.conversations.send({
        conversationId: payload.conversationId,
        body: pickLine(FRIEND_DM_REPLIES, payload.key),
        clientId: createRuntimeIds(clock).next(),
      });
      return;
    }
    if (payload.kind === 'strangerDm') {
      await caller.conversations.send({
        conversationId: payload.conversationId,
        body: pickLine(STRANGER_EXTRA_REPLIES, payload.key),
        clientId: createRuntimeIds(clock).next(),
      });
      return;
    }
    if (payload.kind !== 'friendRequest') return;
    const row = h.sqlite
      .prepare('SELECT status FROM friend_requests WHERE id = ?')
      .get(payload.requestId) as DbRow | undefined;
    if (row === undefined || textOf(row, 'status') !== 'pending') return;
    await caller.friends.respond({ requestId: payload.requestId, accept: true });
  }

  async function runDueJobs(now: number): Promise<void> {
    const due = h.sqlite
      .prepare(
        `SELECT id, payload FROM jobs
          WHERE kind = 'mock.react'
            AND status = 'pending'
            AND run_at <= ?
            AND COALESCE(json_extract(payload, '$.kind'), '') != 'mealWalk'
          ORDER BY run_at, id`,
      )
      .all(now) as DbRow[];
    for (const row of due) {
      const id = textOf(row, 'id');
      let payload: ReactPayload;
      try {
        payload = JSON.parse(textOf(row, 'payload')) as ReactPayload;
      } catch {
        markJob(id, 'failed', new Error('mock.reaction.payload'));
        continue;
      }
      try {
        await executeJob(payload);
        markJob(id, 'done');
      } catch (error) {
        markJob(id, 'failed', error);
      }
    }
  }

  async function tick(): Promise<void> {
    if (!mockWorld) return;
    const now = clock.now();
    const world = loadWorld();
    const walkDeps = {
      h,
      clock,
      seed,
      routing,
      vertices: world.vertices,
      callerFor,
      hasKey,
    };
    await mealWalks.scan(walkDeps);
    await mealWalks.tick(walkDeps);
    advanceMovement(now);
    await topUpIntents(now);
    await topUpOpenTables({
      h,
      clock,
      keys,
      seed,
      strangerIds: world.strangers.map((s) => s.userId),
      callerFor,
    });
    scanTriggers();
    await runDueJobs(now);
  }

  function start(): void {
    if (!mockWorld || running) return;
    running = true;
    backfill(clock.now());
    timer = setInterval(() => {
      // A slow tick must not overlap the next one and run a due job twice.
      if (ticking) return;
      ticking = true;
      tick()
        .catch((error: unknown) => {
          log?.warn({ err: String(error) }, 'mock driver tick failed');
        })
        .finally(() => {
          ticking = false;
        });
    }, MOCK_TICK_MS);
    timer.unref();
  }

  function stop(): void {
    running = false;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    get running() {
      return running;
    },
    start,
    stop,
    tick,
  };
}
