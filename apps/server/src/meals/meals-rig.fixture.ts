/**
 * Shared fixture for the WP4.2 meal/guest tests: a full `buildApp` on an
 * in-memory DB, a manual job runner, raw HTTP helpers and small place/profile
 * seed helpers. Nothing here assumes meal behaviour; tests read the response
 * shapes through the shared schemas.
 */
import {
  HOUR_MS,
  MEAL_REF_CHARS,
  createFakeClock,
  createIdFactory,
  destination,
  fixedClock,
  mulberry32,
  type CuisineKey,
  type FakeClock,
  type FoodKey,
  type GuestJoinOutput,
  type MealCreateInviteLinkOutput,
  type MealCreateOutput,
  type MealDeckOutput,
  type MealInviteOutput,
  type MealInvitesForMeOutput,
  type MealMeetInput,
  type MealSwipeOutput,
  type MealView,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createHmac } from 'node:crypto';

import { buildApp } from '../app';
import { newGuestToken } from '../auth/guest';
import { createTestDb, type DbHandle } from '../db';
import { insertRow, validRow } from '../db/test-fixtures';
import { seedBase } from '../seed/base';
import {
  KEYS,
  NOW,
  addFriend,
  addUser,
  aliasFor,
  eventsOfType,
  expectTrpcError,
  mutateRaw,
  nextId,
  queryRaw,
  readData,
  setIntent,
  signIn,
  spyPublishes,
  trpcError,
  GATE,
  type PublisherSpy,
} from '../social/social-rig.fixture';

export {
  NOW,
  GATE,
  addUser,
  addFriend,
  signIn,
  spyPublishes,
  eventsOfType,
  nextId,
  aliasFor,
  setIntent,
  queryRaw,
  mutateRaw,
  expectTrpcError,
};
export type { PublisherSpy };

/** Re-export the social rig's raw helpers under the names tests expect. */
export { readData, trpcError };

/** Alias of `readData` for meal tests. */
export const data = readData;

/** Alias of `trpcError` for meal tests. */
export const errorOf = trpcError;

export interface MealRig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  logs: string[];
}

const rigs: MealRig[] = [];

/** Closes every rig this module opened (also their DBs); works in afterEach. */
export async function closeMealRigs(): Promise<void> {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
}

function buildRig(h: DbHandle, clock: FakeClock, logs: string[]): MealRig {
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    mockDriver: 'off',
    jobs: 'manual',
    logger: {
      level: 'info',
      stream: {
        write(chunk: string) {
          logs.push(chunk);
        },
      },
    },
  });
  return { app, h, clock, logs };
}

/** A fresh in-memory meal rig at Monday 12:00 Taipei. */
export function makeMealRig(): MealRig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const rig = buildRig(h, clock, []);
  rigs.push(rig);
  return rig;
}

/** Closes the app but keeps its DB and clock, then builds a new app over them. */
export async function rebootMealRig(rig: MealRig): Promise<MealRig> {
  const index = rigs.indexOf(rig);
  if (index >= 0) rigs.splice(index, 1);
  await rig.app.close();
  const next = buildRig(rig.h, rig.clock, rig.logs);
  rigs.push(next);
  return next;
}

const QUERY_PATHS = new Set([
  'health.ping',
  'meals.get',
  'meals.listMine',
  'meals.invitesForMe',
  'meals.joinable',
  'meals.table',
  'meals.deck',
  'guest.preview',
]);

/** Calls a procedure: GET for queries, POST for mutations. */
export function call(
  rig: MealRig,
  cookie: string | null,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  if (QUERY_PATHS.has(path)) return queryRaw(rig, cookie ?? '', path, input);
  return mutateRaw(rig, cookie ?? '', path, input);
}

/** Reads one cookie pair (`name=value`) from a response's Set-Cookie header. */
export function cookieFrom(response: LightMyRequestResponse, name: string): string {
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const found = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (found === undefined) throw new Error(`response set no ${name} cookie`);
  return found.split(';')[0] ?? '';
}

/** Joins cookie pairs into one `Cookie` header value. */
export function withCookies(...cookies: Array<string | null | undefined>): string {
  return cookies
    .filter((cookie): cookie is string => cookie !== undefined && cookie !== null && cookie !== '')
    .join('; ');
}

let placeSerial = 0;
const PLACE_IDS = createIdFactory(fixedClock(NOW), mulberry32(0x6d65616c));

export interface NearPlaceOptions {
  dxM: number;
  dyM: number;
  category: CuisineKey;
  priceMin?: number | null;
  priceMax?: number | null;
  /** `always` = open 24/7, `closed` = known hours but shut at noon, `unknown` = no hours. */
  hours?: 'always' | 'closed' | 'unknown';
  rating?: number | null;
  status?: 'active' | 'closed' | 'hidden' | 'deleted';
}

function townIdOf(h: DbHandle): string | null {
  const row = h.sqlite.prepare('SELECT id FROM towns ORDER BY rowid LIMIT 1').get() as
    { id: string } | undefined;
  return row?.id ?? null;
}

/** Inserts one place `dxM`/`dyM` metres from `center`; returns its id. */
export function addPlaceNear(
  h: DbHandle,
  center: { lat: number; lng: number },
  opts: NearPlaceOptions,
): string {
  placeSerial += 1;
  const id = PLACE_IDS.next();
  const distance = Math.hypot(opts.dxM, opts.dyM);
  const bearing = (Math.atan2(opts.dxM, opts.dyM) * 180) / Math.PI;
  const point = distance === 0 ? center : destination(center, bearing, distance);
  const name = `示範店 ${placeSerial}`;
  const hours = opts.hours ?? 'always';
  const rating = opts.rating === undefined ? 4.2 : opts.rating;

  insertRow(h.sqlite, 'places', {
    id,
    town_id: townIdOf(h),
    name,
    category: opts.category,
    lat: point.lat,
    lng: point.lng,
    address: null,
    price_min: opts.priceMin === undefined ? 100 : opts.priceMin,
    price_max: opts.priceMax === undefined ? 180 : opts.priceMax,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating,
    rating_count: rating === null ? null : 10,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: hours === 'unknown' ? 'none' : 'mock',
    hours_raw: null,
    hours_checked_at: NOW,
    status: opts.status ?? 'active',
    why: null,
    search_name: name,
    search_initials: '',
    is_mock: 1,
    updated_at: NOW,
    created_at: NOW,
  });

  if (hours !== 'unknown') {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      insertRow(h.sqlite, 'place_hours', {
        place_id: id,
        weekday,
        open_min: 0,
        close_min: hours === 'always' ? 1440 : 60,
        created_at: NOW,
      });
    }
  }
  return id;
}

/**
 * Adds `n` active, always-open places at distinct distances (80 m + 60 m per
 * step) cycling through six cuisines. Returns their ids.
 */
export function seedDeckPlaces(
  h: DbHandle,
  center: { lat: number; lng: number },
  n: number,
): string[] {
  const cuisines: readonly CuisineKey[] = [
    'ramen',
    'curry',
    'noodles',
    'bento',
    'dessert',
    'coffee',
  ];
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    ids.push(
      addPlaceNear(h, center, {
        dxM: 0,
        dyM: 80 + 60 * i,
        category: cuisines[i % cuisines.length] ?? 'ramen',
        hours: 'always',
      }),
    );
  }
  return ids;
}

export interface CreateMealOptions {
  meetAt?: number;
  meet?: MealMeetInput;
  mode?: 'swipe' | 'fixed';
  placeId?: string;
  foodKeys?: FoodKey[];
  budgetMax?: number | null;
  inviteUserIds?: string[];
  openToNearby?: boolean;
  approvalRequired?: boolean;
  womenOnly?: boolean;
  sameSchoolOnly?: boolean;
  capacity?: number;
}

/** Calls `meals.create` with the simple defaults the tests mostly want. */
export function createMeal(
  rig: MealRig,
  cookie: string,
  opts: CreateMealOptions = {},
): Promise<MealCreateOutput> {
  const input = {
    meetAt: opts.meetAt ?? rig.clock.now() + 2 * HOUR_MS,
    meet: opts.meet ?? { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
    mode: opts.mode ?? 'swipe',
    ...(opts.placeId === undefined ? {} : { placeId: opts.placeId }),
    foodKeys: opts.foodKeys ?? [],
    budgetMax: opts.budgetMax ?? null,
    inviteUserIds: opts.inviteUserIds ?? [],
    openToNearby: opts.openToNearby ?? false,
    approvalRequired: opts.approvalRequired ?? false,
    womenOnly: opts.womenOnly ?? false,
    sameSchoolOnly: opts.sameSchoolOnly ?? false,
    ...(opts.capacity === undefined ? {} : { capacity: opts.capacity }),
  };
  return call(rig, cookie, 'meals.create', input).then((response) =>
    readData<MealCreateOutput>(response),
  );
}

/** Reads `meals.get` (and so also validates the wire shape). */
export function getMeal(rig: MealRig, cookie: string, id: string): Promise<MealView> {
  return call(rig, cookie, 'meals.get', { id }).then((response) => readData<MealView>(response));
}

/** Reads the current round's `meals.deck`. */
export function getDeck(rig: MealRig, cookie: string, id: string): Promise<MealDeckOutput> {
  return call(rig, cookie, 'meals.deck', { id }).then((response) =>
    readData<MealDeckOutput>(response),
  );
}

/** Invites one friend by user id and accepts the invite as `inviteeCookie`. */
export async function inviteAndAccept(
  rig: MealRig,
  hostCookie: string,
  invitee: { userId: string; cookie: string },
  mealId: string,
): Promise<void> {
  readData<MealInviteOutput>(
    await call(rig, hostCookie, 'meals.invite', { id: mealId, userIds: [invitee.userId] }),
  );
  const invites = readData<MealInvitesForMeOutput>(
    await call(rig, invitee.cookie, 'meals.invitesForMe', {}),
  );
  const invite = invites.items.find((item) => item.mealId === mealId);
  if (invite === undefined) throw new Error(`no pending invite for ${invitee.userId}`);
  readData(
    await call(rig, invitee.cookie, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'accept',
    }),
  );
}

/** Creates a guest link and joins anonymously; returns the guest's cookie and row id. */
export async function joinAsGuest(
  rig: MealRig,
  hostCookie: string,
  mealId: string,
  nickname = '訪客',
): Promise<{ cookie: string; guestId: string }> {
  const link = readData<MealCreateInviteLinkOutput>(
    await call(rig, hostCookie, 'meals.createInviteLink', { id: mealId }),
  );
  const response = await call(rig, null, 'guest.join', { token: link.token, nickname });
  readData<GuestJoinOutput>(response);
  const cookie = cookieFrom(response, 'bm_gst');
  const row = rig.h.sqlite
    .prepare('SELECT id FROM meal_guests WHERE meal_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(mealId) as { id: string } | undefined;
  if (row === undefined) throw new Error(`guest join created no meal_guests row for ${mealId}`);
  return { cookie, guestId: row.id };
}

/** Swipes every card of the current round; returns the last swipe response. */
export async function swipeEveryCard(
  rig: MealRig,
  cookie: string,
  mealId: string,
  liked: (placeId: string, position: number) => boolean,
): Promise<MealSwipeOutput | null> {
  const deck = await getDeck(rig, cookie, mealId);
  let last: MealSwipeOutput | null = null;
  for (const card of deck.cards) {
    last = readData<MealSwipeOutput>(
      await call(rig, cookie, 'meals.swipe', {
        id: mealId,
        placeId: card.placeId,
        liked: liked(card.placeId, card.position),
      }),
    );
  }
  return last;
}

export function setGender(h: DbHandle, userId: string, gender: 'female' | 'male' | 'other'): void {
  h.sqlite.prepare('UPDATE profiles SET gender = ? WHERE user_id = ?').run(gender, userId);
}

export function setSchoolVerified(h: DbHandle, userId: string, schoolId: string | null): void {
  h.sqlite
    .prepare('UPDATE profiles SET school_id = ?, school_verified_at = ? WHERE user_id = ?')
    .run(schoolId, schoolId === null ? null : NOW, userId);
}

export function setTableAck(h: DbHandle, userId: string, at: number | null): void {
  h.sqlite.prepare('UPDATE profiles SET table_rules_ack_at = ? WHERE user_id = ?').run(at, userId);
}

/**
 * Sends `presence.update` at the rig's current instant. `presence.update`
 * accepts one fix per 5 s, so callers must advance the clock by at least
 * `PRESENCE_UPDATE_MIN_INTERVAL_MS` between fixes.
 */
export function fixFor(
  rig: MealRig,
  cookie: string,
  point: { lat: number; lng: number },
): Promise<LightMyRequestResponse> {
  return mutateRaw(rig, cookie, 'presence.update', {
    ...point,
    accuracy: 12,
    at: rig.clock.now(),
  });
}

export function addBlock(h: DbHandle, blockerId: string, blockedId: string): void {
  insertRow(h.sqlite, 'blocks', {
    blocker_id: blockerId,
    blocked_id: blockedId,
    created_at: NOW,
  });
}

/** The §8.9 wire ref for a member key (`u:<id>` or `g:<id>`). */
export function mealRefOf(mealId: string, memberKey: string): string {
  const digest = createHmac('sha256', KEYS.mealRef)
    .update(`${mealId}|${memberKey}`)
    .digest('base64url');
  return digest.slice(0, MEAL_REF_CHARS);
}

export type MealFixtureState = 'choosing' | 'decided' | 'done' | 'expired' | 'cancelled';

export interface MealRowOptions {
  hostUserId: string;
  meetAt?: number;
  state?: MealFixtureState;
  mode?: 'swipe' | 'fixed';
  openToNearby?: boolean;
  approvalRequired?: boolean;
  womenOnly?: boolean;
  sameSchoolOnly?: boolean;
  capacity?: number;
  meet?: { lat: number; lng: number; label?: string };
  title?: string;
  isMock?: boolean;
  placeId?: string | null;
  deckRound?: number;
}

/** Inserts one `meals` row (no members, filters, chat or jobs); returns its id. */
export function addMealRow(h: DbHandle, opts: MealRowOptions): string {
  const id = nextId();
  const point = opts.meet ?? GATE;
  insertRow(h.sqlite, 'meals', {
    ...validRow('meals', { mealId: id, userId: opts.hostUserId }),
    title: opts.title ?? '測試飯局',
    meet_at: opts.meetAt ?? NOW + 60 * 60_000,
    meet_lat: point.lat,
    meet_lng: point.lng,
    meet_label: opts.meet?.label ?? '校門口',
    state: opts.state ?? 'choosing',
    mode: opts.mode ?? 'swipe',
    place_id: opts.placeId ?? null,
    open_to_nearby: opts.openToNearby === true ? 1 : 0,
    approval_required: opts.approvalRequired === true ? 1 : 0,
    women_only: opts.womenOnly === true ? 1 : 0,
    same_school_only: opts.sameSchoolOnly === true ? 1 : 0,
    capacity: opts.capacity ?? 5,
    deck_round: opts.deckRound ?? 1,
    is_mock: opts.isMock === true ? 1 : 0,
  });
  return id;
}

export interface MealMemberOptions {
  userId?: string;
  guestId?: string;
  role?: 'host' | 'member';
  status?: 'invited' | 'requested' | 'joined' | 'declined' | 'left' | 'removed';
  joinedAt?: number;
  swipeDoneAt?: number | null;
}

/** Inserts one `meal_members` row; returns its member key. */
export function addMealMemberRow(h: DbHandle, mealId: string, opts: MealMemberOptions): string {
  const userId = opts.userId ?? null;
  const guestId = opts.guestId ?? null;
  if ((userId === null) === (guestId === null)) {
    throw new Error('a member needs exactly one of userId or guestId');
  }
  const memberKey = guestId !== null ? `g:${guestId}` : `u:${userId ?? ''}`;
  insertRow(h.sqlite, 'meal_members', {
    ...validRow('meal_members', {
      mealId,
      userId: userId ?? undefined,
      memberKey,
    }),
    user_id: userId,
    guest_id: guestId,
    role: opts.role ?? 'member',
    status: opts.status ?? 'joined',
    joined_at: opts.joinedAt ?? NOW,
    swipe_done_at: opts.swipeDoneAt ?? null,
  });
  return memberKey;
}

export interface GuestRowOptions {
  guestId?: string;
  nickname?: string;
  species?: string;
  colour?: string;
  /** Adds the joined `g:<id>` member row too (default true). */
  join?: boolean;
}

export interface GuestRows {
  guestId: string;
  token: string;
  /** A ready-to-send `Cookie` header value (`bm_gst=<token>`). */
  cookie: string;
  memberKey: string;
}

/** Inserts a `meal_guests` row plus (by default) its joined member row. */
export function addGuest(h: DbHandle, mealId: string, opts: GuestRowOptions = {}): GuestRows {
  const guestId = opts.guestId ?? nextId();
  const { token, tokenHash } = newGuestToken();
  insertRow(h.sqlite, 'meal_guests', {
    id: guestId,
    meal_id: mealId,
    nickname: opts.nickname ?? '訪客',
    species: opts.species ?? 'pig',
    colour: opts.colour ?? 'orig',
    token_hash: tokenHash,
    created_at: NOW,
  });
  const memberKey = `g:${guestId}`;
  if (opts.join !== false) {
    addMealMemberRow(h, mealId, { guestId, status: 'joined' });
  }
  return { guestId, token, cookie: `bm_gst=${token}`, memberKey };
}

export interface MealLinkOptions {
  createdBy: string;
  expiresAt?: number;
  token?: string;
  tokenHash?: string;
}

/** Inserts a `meal_links` row and returns the raw token a visitor would use. */
export function addMealLink(
  h: DbHandle,
  mealId: string,
  opts: MealLinkOptions,
): { token: string; tokenHash: string; expiresAt: number } {
  const generated = newGuestToken();
  const token = opts.token ?? generated.token;
  const tokenHash = opts.tokenHash ?? generated.tokenHash;
  const expiresAt = opts.expiresAt ?? NOW + 24 * 60 * 60_000;
  insertRow(h.sqlite, 'meal_links', {
    token_hash: tokenHash,
    meal_id: mealId,
    created_by: opts.createdBy,
    expires_at: expiresAt,
    created_at: NOW,
  });
  return { token, tokenHash, expiresAt };
}

export interface MealInviteOptions {
  mealId: string;
  fromUserId: string;
  toUserId: string;
  note?: string | null;
  status?: 'pending' | 'accepted' | 'declined' | 'expired';
  respondedAt?: number | null;
  createdAt?: number;
}

/** Inserts one `meal_invites` row; returns its (UUIDv7) id. */
export function addInviteRow(h: DbHandle, opts: MealInviteOptions): string {
  const id = nextId();
  insertRow(h.sqlite, 'meal_invites', {
    id,
    meal_id: opts.mealId,
    from_user_id: opts.fromUserId,
    to_user_id: opts.toUserId,
    note: opts.note ?? null,
    status: opts.status ?? 'pending',
    responded_at: opts.respondedAt ?? null,
    created_at: opts.createdAt ?? NOW,
  });
  return id;
}

/** Inserts this round's `meal_candidates` rows from a place list. */
export function seedMealCandidates(
  h: DbHandle,
  mealId: string,
  placeIds: readonly string[],
  round = 1,
): void {
  placeIds.forEach((placeId, position) => {
    insertRow(h.sqlite, 'meal_candidates', {
      meal_id: mealId,
      deck_round: round,
      position,
      place_id: placeId,
      why: null,
      score: 0.5,
      created_at: NOW,
    });
  });
}

/** Inserts a `kind = 'meal'` conversation with one member row per member key. */
export function addMealChat(h: DbHandle, mealId: string, memberKeys: readonly string[]): string {
  const conversationId = nextId();
  insertRow(h.sqlite, 'conversations', {
    ...validRow('conversations', { conversationId, mealId }),
    kind: 'meal',
    meal_id: mealId,
    dm_key: null,
  });
  for (const memberKey of memberKeys) {
    insertRow(h.sqlite, 'conversation_members', {
      conversation_id: conversationId,
      member_key: memberKey,
      last_read_message_id: null,
      muted: 0,
      joined_at: NOW,
      left_at: null,
      created_at: NOW,
    });
  }
  return conversationId;
}
