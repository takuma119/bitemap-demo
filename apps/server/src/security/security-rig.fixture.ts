/**
 * Shared fixture for the WP6.4 security audit tests.
 * Builds full Fastify app instances on in-memory SQLite DBs with a fake clock
 * and provides HTTP helpers for `app.inject`.
 */
import {
  MEAL_MEET_STEP_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type FakeClock,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import sharp from 'sharp';

import { buildApp, type BuildAppOptions } from '../app';
import { GUEST_COOKIE, newGuestToken } from '../auth/guest';
import type { OAuthClient, OAuthConfig } from '../auth/oauth';
import { DbSessionStore, SESSION_COOKIE } from '../auth/session';
import { DevSmsAdapter } from '../auth/sms';
import { createTestDb, type DbHandle } from '../db';
import { insertRow } from '../db/test-fixtures';
import { MemoryMediaStore } from '../photos/media-store';
import { seedBase } from '../seed/base';

/** Monday 12:00 Taipei, frozen daytime for deterministic tests. */
export const SEC_NOW = taipeiTimeAt('2026-12-07', 12 * 60);
export const SEC_HOST = '127.0.0.1:5181';
export const SEC_ORIGIN = `http://${SEC_HOST}`;
/** 校門口, the seeded town's first spot. */
export const SEC_GATE = { lat: 24.957228, lng: 121.240428 };

/** Public origin OAuth callback URLs are derived from in these tests. */
export const SEC_OAUTH_ORIGIN = 'https://bitemap.sec-test.example';
/**
 * Deliberately distinctive fake OAuth credentials: a redaction test asserts
 * that none of these strings ever appears in an HTTP response.
 */
export const SEC_LINE_CLIENT_ID = 'sec-line-client-id-7f3a';
export const SEC_LINE_CLIENT_SECRET = 'sec-line-client-secret-9c1b';
export const SEC_GOOGLE_CLIENT_ID = 'sec-google-client-id-2d8e';
export const SEC_GOOGLE_CLIENT_SECRET = 'sec-google-client-secret-5a4f';

/** A provider client that builds URLs and exchanges codes without any network. */
export function fakeOAuthClient(subject = 'sec-oauth-subject'): OAuthClient {
  return {
    buildAuthorizeUrl(provider, params) {
      const base =
        provider === 'line'
          ? 'https://access.line.me/oauth2/v2.1/authorize'
          : 'https://accounts.google.com/o/oauth2/v2/auth';
      const url = new URL(base);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('redirect_uri', params.redirectUri);
      url.searchParams.set('state', params.state);
      url.searchParams.set('nonce', params.nonce);
      url.searchParams.set('code_challenge', params.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },
    exchangeCode() {
      return Promise.resolve({ subject });
    },
  };
}

/** An `OAuthConfig` with fake credentials; disable a provider to test 404s. */
export function makeOAuthConfig(
  opts: { line?: boolean; google?: boolean; client?: OAuthClient } = {},
): OAuthConfig {
  return {
    publicOrigin: SEC_OAUTH_ORIGIN,
    line:
      opts.line === false
        ? null
        : { clientId: SEC_LINE_CLIENT_ID, clientSecret: SEC_LINE_CLIENT_SECRET },
    google:
      opts.google === false
        ? null
        : { clientId: SEC_GOOGLE_CLIENT_ID, clientSecret: SEC_GOOGLE_CLIENT_SECRET },
    client: opts.client ?? fakeOAuthClient(),
  };
}

const IDS = createIdFactory(fixedClock(SEC_NOW), mulberry32(0x5ec0a1d));

export function nextSecId(): string {
  return IDS.next();
}

export interface SecurityRig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  media: MemoryMediaStore;
  sms: DevSmsAdapter;
  sessions: DbSessionStore;
  townId: string;
}

const openRigs: SecurityRig[] = [];

export async function closeSecurityRigs(): Promise<void> {
  for (const rig of openRigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  openRigs.length = 0;
}

export function makeSecurityRig(opts: Partial<BuildAppOptions> = {}): SecurityRig {
  const h = opts.db ?? createTestDb();
  if (opts.db === undefined) {
    seedBase(h);
  }
  const clock = (opts.clock as FakeClock | undefined) ?? createFakeClock(SEC_NOW);
  const media = new MemoryMediaStore();
  const sms = new DevSmsAdapter({ clock });
  const sessions = new DbSessionStore(h, clock);
  const app = buildApp({
    db: h,
    clock,
    media,
    sms,
    sessionStore: sessions,
    devAuth: false,
    nodeEnv: 'test',
    cookieSecure: false,
    logger: false,
    ...opts,
  });
  const townRow = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as
    { id: string } | undefined;
  const rig: SecurityRig = {
    app,
    h,
    clock,
    media,
    sms,
    sessions,
    townId: townRow?.id ?? '',
  };
  openRigs.push(rig);
  return rig;
}

let userSeq = 0;

export interface CreatedUser {
  userId: string;
  handle: string;
  phone: string;
  cookie: string;
}

export function createUser(
  rig: SecurityRig,
  opts: {
    role?: 'user' | 'admin';
    status?: 'active' | 'banned';
    handle?: string;
    displayName?: string;
    phone?: string;
    createdAt?: number;
    phoneSearchable?: boolean;
  } = {},
): CreatedUser {
  userSeq += 1;
  const userId = nextSecId();
  const handle = opts.handle ?? `secuser${userSeq}`;
  const phone = opts.phone ?? `+886910${String(100000 + userSeq).slice(-6)}`;
  const createdAt = opts.createdAt ?? rig.clock.now() - 48 * 60 * 60_000;

  insertRow(rig.h.sqlite, 'users', {
    id: userId,
    phone_e164: phone,
    role: opts.role ?? 'user',
    status: opts.status ?? 'active',
    is_mock: 0,
    adult_confirmed_at: createdAt,
    created_at: createdAt,
    deleted_at: null,
  });
  insertRow(rig.h.sqlite, 'profiles', {
    user_id: userId,
    display_name: opts.displayName ?? `使用者${userSeq}`,
    handle,
    species: 'pig',
    colour: 'orig',
    hat: null,
    acc: null,
    budget_band: 'any',
    visibility: 'anon',
    town_id: rig.townId || null,
    home_lat: null,
    home_lng: null,
    gender: null,
    line_id: null,
    school_id: null,
    school_verified_at: null,
    total_xp: 0,
    bites_balance: 500,
    title_key: 'newbie',
    phone_searchable: opts.phoneSearchable === false ? 0 : 1,
    mock_visible: 1,
    demo_location_on: 0,
    demo_lat: null,
    demo_lng: null,
    clock_speed: 1,
    deck_taught: 0,
    table_rules_ack_at: createdAt,
    onboarding_done_at: createdAt,
    starter_pack_at: createdAt,
    updated_at: createdAt,
    created_at: createdAt,
  });

  const token = rig.sessions.create(userId);
  return { userId, handle, phone, cookie: `${SESSION_COOKIE}=${token}` };
}

export function insertTestPlace(
  rig: SecurityRig,
  opts: {
    id?: string;
    name?: string;
    createdBy?: string | null;
    lat?: number;
    lng?: number;
    createdAt?: number;
  } = {},
): string {
  const id = opts.id ?? nextSecId();
  const now = opts.createdAt ?? rig.clock.now();
  const name = opts.name ?? `測試店家${id.slice(-4)}`;
  insertRow(rig.h.sqlite, 'places', {
    id,
    town_id: rig.townId || null,
    name,
    category: 'ramen',
    lat: opts.lat ?? SEC_GATE.lat,
    lng: opts.lng ?? SEC_GATE.lng,
    address: '中壢區實踐路 1 號',
    price_min: 120,
    price_max: 200,
    phone: '',
    website: '',
    source: 'user',
    created_by: opts.createdBy ?? null,
    rating: null,
    rating_count: null,
    rating_source: null,
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'none',
    hours_raw: '',
    hours_checked_at: now,
    status: 'active',
    why: null,
    search_name: name.toLowerCase(),
    search_initials: '',
    is_mock: 0,
    updated_at: now,
    created_at: now,
  });
  return id;
}

export function insertTestMeal(
  rig: SecurityRig,
  hostUserId: string,
  opts: { id?: string; openToNearby?: boolean } = {},
): { mealId: string; conversationId: string } {
  const mealId = opts.id ?? nextSecId();
  const conversationId = nextSecId();
  const now = rig.clock.now();
  const meetAt = Math.ceil((now + 60 * 60_000) / MEAL_MEET_STEP_MS) * MEAL_MEET_STEP_MS;
  insertRow(rig.h.sqlite, 'meals', {
    id: mealId,
    host_user_id: hostUserId,
    title: '測試約飯',
    meet_at: meetAt,
    meet_lat: SEC_GATE.lat,
    meet_lng: SEC_GATE.lng,
    meet_label: '校門口',
    meet_spot_id: null,
    mode: 'swipe',
    place_id: null,
    state: 'choosing',
    budget_max: null,
    open_to_nearby: opts.openToNearby ? 1 : 0,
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
    updated_at: now,
    version: 1,
    created_at: now,
  });
  insertRow(rig.h.sqlite, 'meal_members', {
    meal_id: mealId,
    member_key: `u:${hostUserId}`,
    user_id: hostUserId,
    guest_id: null,
    role: 'host',
    status: 'joined',
    joined_at: now,
    swipe_done_at: null,
    eta_min: null,
    eta_at: null,
    arrived_at: null,
    arrival_method: null,
    created_at: now,
  });
  insertRow(rig.h.sqlite, 'conversations', {
    id: conversationId,
    kind: 'meal',
    meal_id: mealId,
    dm_key: null,
    last_message_at: now,
    created_at: now,
  });
  insertRow(rig.h.sqlite, 'conversation_members', {
    conversation_id: conversationId,
    member_key: `u:${hostUserId}`,
    last_read_message_id: null,
    muted: 0,
    joined_at: now,
    left_at: null,
    created_at: now,
  });
  return { mealId, conversationId };
}

export function createGuestForMeal(
  rig: SecurityRig,
  mealId: string,
  conversationId?: string,
): { guestId: string; cookie: string } {
  const guestId = nextSecId();
  const { token, tokenHash } = newGuestToken();
  const now = rig.clock.now();
  insertRow(rig.h.sqlite, 'meal_guests', {
    id: guestId,
    meal_id: mealId,
    nickname: '測試訪客',
    species: 'pig',
    colour: 'orig',
    token_hash: tokenHash,
    created_at: now,
  });
  insertRow(rig.h.sqlite, 'meal_members', {
    meal_id: mealId,
    member_key: `g:${guestId}`,
    user_id: null,
    guest_id: guestId,
    role: 'member',
    status: 'joined',
    joined_at: now,
    swipe_done_at: null,
    eta_min: null,
    eta_at: null,
    arrived_at: null,
    arrival_method: null,
    created_at: now,
  });
  if (conversationId !== undefined) {
    insertRow(rig.h.sqlite, 'conversation_members', {
      conversation_id: conversationId,
      member_key: `g:${guestId}`,
      last_read_message_id: null,
      muted: 0,
      joined_at: now,
      left_at: null,
      created_at: now,
    });
  }
  return { guestId, cookie: `${GUEST_COOKIE}=${token}` };
}

export async function trpcQuery(
  app: FastifyInstance,
  path: string,
  input?: unknown,
  opts: { cookie?: string; headers?: Record<string, string>; remoteAddress?: string } = {},
): Promise<LightMyRequestResponse> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const headers: Record<string, string> = {
    host: SEC_HOST,
    ...opts.headers,
  };
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  return app.inject({
    method: 'GET',
    url: `/api/trpc/${path}${qs}`,
    headers,
    remoteAddress: opts.remoteAddress,
  });
}

export async function trpcMutate(
  app: FastifyInstance,
  path: string,
  input?: unknown,
  opts: {
    cookie?: string;
    headers?: Record<string, string>;
    origin?: string | null;
    remoteAddress?: string;
  } = {},
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {
    host: SEC_HOST,
    'content-type': 'application/json',
    ...opts.headers,
  };
  if (opts.origin !== null) {
    headers.origin = opts.origin ?? SEC_ORIGIN;
  }
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  return app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers,
    payload: JSON.stringify(input ?? {}),
    remoteAddress: opts.remoteAddress,
  });
}

export async function makeTinyJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 120, b: 80 } },
  })
    .jpeg()
    .toBuffer();
}

export async function makeTinyWebp(): Promise<Buffer> {
  return sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 120, b: 80 } },
  })
    .webp()
    .toBuffer();
}
