import {
  DELETED_DISPLAY_NAME,
  DELETED_HANDLE_PREFIX,
  DELETED_HANDLE_RANDOM_CHARS,
  createFakeClock,
  fixedClock,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { DbSessionStore } from '../auth/session';
import { createTestDb, type DbHandle } from '../db';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { buildAccountFixture, FIXTURE_NOW, MARKERS, type AccountFixture } from './fixture';
import { linkValue, USER_DATA_TABLES } from './user-data';

const NOW = FIXTURE_NOW;
const ORIGIN = 'http://127.0.0.1:5181';
const HOST = '127.0.0.1:5181';
const MUTATION_HEADERS = {
  origin: ORIGIN,
  host: HOST,
  'content-type': 'application/json',
};

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  fixture: AccountFixture;
}

const rigs: Rig[] = [];

afterEach(async () => {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
});

function makeRig(): Rig {
  const h = createTestDb();
  const fixture = buildAccountFixture(h);
  const app = buildApp({
    db: h,
    clock: fixedClock(NOW),
    nodeEnv: 'test',
    devAuth: true,
    cookieSecure: false,
  });
  const rig = { app, h, fixture };
  rigs.push(rig);
  return rig;
}

function cookieFrom(response: LightMyRequestResponse): string {
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const cookie = cookies.find((value) => value.startsWith('bm_sid='));
  if (cookie === undefined) throw new Error('no session cookie');
  return cookie.split(';')[0] ?? '';
}

async function signIn(rig: Rig, userId: string): Promise<string> {
  const response = await rig.app.inject({
    method: 'POST',
    url: '/api/dev/session',
    headers: MUTATION_HEADERS,
    payload: { userId },
  });
  return cookieFrom(response);
}

function trpcPost(
  rig: Rig,
  path: string,
  payload: object,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...MUTATION_HEADERS, ...(cookie === undefined ? {} : { cookie }) },
    payload,
  });
}

interface SqlColumn {
  name: string;
  type: string;
  pk: number;
}

function allTables(h: DbHandle): string[] {
  return (
    h.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .filter((name) => !name.startsWith('__drizzle'));
}

function primaryKey(h: DbHandle, table: string): string[] {
  const columns = h.sqlite.prepare(`PRAGMA table_info("${table}")`).all() as SqlColumn[];
  return columns
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk)
    .map((column) => column.name);
}

function rowKey(h: DbHandle, table: string, row: Record<string, unknown>): string {
  const pk = primaryKey(h, table);
  const parts = pk.length === 0 ? [JSON.stringify(row)] : pk.map((column) => String(row[column]));
  return `${table}|${parts.join('|')}`;
}

function snapshot(h: DbHandle): Map<string, string> {
  const rows = new Map<string, string>();
  for (const table of allTables(h)) {
    const tableRows = h.sqlite.prepare(`SELECT * FROM "${table}"`).all() as Record<
      string,
      unknown
    >[];
    for (const row of tableRows) rows.set(rowKey(h, table, row), JSON.stringify(row));
  }
  return rows;
}

/** Rows §22 is allowed to change or delete. */
function rowsTouchedByDeletion(h: DbHandle, userId: string): Set<string> {
  const touched = new Set<string>();
  for (const [table, columns] of Object.entries(USER_DATA_TABLES)) {
    const where = columns.map((column) => `"${column}" = ?`).join(' OR ');
    const params = columns.map((column) => linkValue(column, userId));
    const rows = h.sqlite
      .prepare(`SELECT * FROM "${table}" WHERE ${where}`)
      .all(...params) as Record<string, unknown>[];
    for (const row of rows) touched.add(rowKey(h, table, row));
  }
  // Deleting my precise shares cascades their target rows.
  const shares = h.sqlite
    .prepare('SELECT id FROM precise_shares WHERE user_id = ?')
    .all(userId) as { id: string }[];
  for (const share of shares) {
    const targets = h.sqlite
      .prepare('SELECT * FROM precise_share_targets WHERE share_id = ?')
      .all(share.id) as Record<string, unknown>[];
    for (const row of targets) touched.add(rowKey(h, 'precise_share_targets', row));
  }
  // OTP rows are phone-keyed and deleted with the account, though the table is
  // deliberately not user-linked.
  const user = h.sqlite.prepare('SELECT phone_e164 FROM users WHERE id = ?').get(userId) as
    { phone_e164: string | null } | undefined;
  if (user?.phone_e164 !== null && user?.phone_e164 !== undefined) {
    const otps = h.sqlite
      .prepare('SELECT * FROM otp_codes WHERE phone_e164 = ?')
      .all(user.phone_e164) as Record<string, unknown>[];
    for (const row of otps) touched.add(rowKey(h, 'otp_codes', row));
  }
  return touched;
}

/** Every marker string still present in a non-message TEXT value. */
function markerHits(h: DbHandle): string[] {
  const hits: string[] = [];
  const markers = Object.values(MARKERS);
  for (const table of allTables(h)) {
    const rows = h.sqlite.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
    for (const row of rows) {
      for (const [column, value] of Object.entries(row)) {
        if (table === 'messages' && column === 'body') continue;
        if (typeof value !== 'string') continue;
        for (const needle of markers) {
          if (value.includes(needle)) hits.push(`${table}.${column}: ${value}`);
        }
      }
    }
  }
  return hits;
}

describe('me.deleteAccount', () => {
  it('rejects a confirm other than 刪除 without changing anything', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    const before = rig.h.sqlite
      .prepare('SELECT display_name, handle FROM profiles WHERE user_id = ?')
      .get(rig.fixture.a);
    const sessionsBefore = rig.h.sqlite
      .prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?')
      .get(rig.fixture.a);

    for (const confirm of ['delete', '删除']) {
      const response = await trpcPost(rig, 'me.deleteAccount', { confirm }, cookie);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { data: { code: 'BAD_REQUEST' } } });
    }
    expect(
      rig.h.sqlite
        .prepare('SELECT display_name, handle FROM profiles WHERE user_id = ?')
        .get(rig.fixture.a),
    ).toEqual(before);
    expect(
      rig.h.sqlite
        .prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?')
        .get(rig.fixture.a),
    ).toEqual(sessionsBefore);
  });

  it('tombstones the account, scrubs PII and keeps the rest byte-identical', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    const { a } = rig.fixture;

    const before = snapshot(rig.h);
    const touched = rowsTouchedByDeletion(rig.h, a);
    const messagesBefore = rig.h.sqlite
      .prepare('SELECT id, body FROM messages WHERE sender_key = ? ORDER BY id')
      .all(`u:${a}`) as { id: string; body: string }[];
    expect(messagesBefore.length).toBeGreaterThan(0);

    const response = await trpcPost(rig, 'me.deleteAccount', { confirm: '刪除' }, cookie);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ result: { data: { ok: true } } });

    const setCookie = response.headers['set-cookie'];
    const cookies =
      setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
    const cleared = cookies.find((value) => value.startsWith('bm_sid='));
    expect(cleared).toBeDefined();
    expect(cleared?.toLowerCase()).toContain('max-age=0');

    // (1) No marker survives anywhere except message bodies.
    expect(markerHits(rig.h)).toEqual([]);

    // (2) Every row not linked to A is unchanged.
    const after = snapshot(rig.h);
    for (const [key, value] of before) {
      if (touched.has(key)) continue;
      expect(after.get(key), `${key} changed`).toBe(value);
    }

    // (3) Messages stay, and their sender resolves to the tombstone.
    const messagesAfter = rig.h.sqlite
      .prepare('SELECT id, body FROM messages WHERE sender_key = ? ORDER BY id')
      .all(`u:${a}`) as { id: string; body: string }[];
    expect(messagesAfter).toEqual(messagesBefore);
    const sender = rig.h.sqlite
      .prepare(
        `SELECT p.display_name AS display_name
           FROM messages m
           JOIN profiles p ON p.user_id = substr(m.sender_key, 3)
          WHERE m.sender_key = ? LIMIT 1`,
      )
      .get(`u:${a}`) as { display_name: string };
    expect(sender.display_name).toBe(DELETED_DISPLAY_NAME);

    // (4) No sessions; the old cookie is rejected.
    expect(
      rig.h.sqlite.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(a),
    ).toEqual({ c: 0 });
    const afterDelete = await rig.app.inject({
      method: 'GET',
      url: '/api/trpc/me.get',
      headers: { cookie },
    });
    expect(afterDelete.statusCode).toBe(401);

    // Tombstones and §22's anonysmisations.
    const user = rig.h.sqlite
      .prepare('SELECT status, deleted_at, phone_e164 FROM users WHERE id = ?')
      .get(a) as { status: string; deleted_at: number; phone_e164: string | null };
    expect(user).toEqual({ status: 'deleted', deleted_at: NOW, phone_e164: null });

    const profile = rig.h.sqlite
      .prepare(
        `SELECT display_name, handle, gender, line_id, school_id, home_lat, home_lng,
                demo_location_on, demo_lat, demo_lng, phone_searchable, visibility
           FROM profiles WHERE user_id = ?`,
      )
      .get(a) as Record<string, unknown>;
    expect(profile['display_name']).toBe(DELETED_DISPLAY_NAME);
    const handle = String(profile['handle']);
    expect(handle.startsWith(DELETED_HANDLE_PREFIX)).toBe(true);
    expect(handle).toHaveLength(DELETED_HANDLE_PREFIX.length + DELETED_HANDLE_RANDOM_CHARS);
    expect(handle).toMatch(/^[a-z2-7]+$/);
    expect(profile).toMatchObject({
      gender: null,
      line_id: null,
      school_id: null,
      home_lat: null,
      home_lng: null,
      demo_location_on: 0,
      demo_lat: null,
      demo_lng: null,
      phone_searchable: 0,
      visibility: 'hidden',
    });

    const visit = rig.h.sqlite
      .prepare('SELECT comment, comment_hidden FROM visits WHERE user_id = ?')
      .get(a) as { comment: string | null; comment_hidden: number };
    expect(visit).toEqual({ comment: null, comment_hidden: 1 });

    const membership = rig.h.sqlite
      .prepare('SELECT left_at FROM conversation_members WHERE member_key = ?')
      .get(`u:${a}`) as { left_at: number | null };
    expect(membership.left_at).toBe(NOW);

    const photo = rig.h.sqlite
      .prepare('SELECT status FROM place_photos WHERE user_id = ?')
      .get(a) as { status: string };
    expect(photo.status).toBe('deleted');

    // (7) Hosted live meals cancel; my membership in someone else's leaves.
    const hosted = rig.h.sqlite
      .prepare('SELECT state FROM meals WHERE id = ?')
      .get(rig.fixture.mealA) as { state: string };
    expect(hosted.state).toBe('cancelled');
    const member = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND user_id = ?')
      .get(rig.fixture.mealB, a) as { status: string };
    expect(member.status).toBe('left');
  });

  it('expires pending meal invites on both sides and leaves answered ones alone', async () => {
    const rig = makeRig();
    const { a, b, mealB } = rig.fixture;
    // The fixture already has a pending A→B and a pending B→A invite. Add a
    // third, already-answered invite that deletion must not touch.
    const answeredId = 'invite-answered';
    rig.h.sqlite
      .prepare(
        `INSERT INTO meal_invites
           (id, meal_id, from_user_id, to_user_id, note, status, responded_at, created_at)
         VALUES (?, ?, ?, ?, NULL, 'accepted', ?, ?)`,
      )
      .run(answeredId, mealB, b, a, NOW - 1000, NOW - 2000);

    const cookie = await signIn(rig, a);
    const response = await trpcPost(rig, 'me.deleteAccount', { confirm: '刪除' }, cookie);
    expect(response.statusCode).toBe(200);

    const invites = rig.h.sqlite
      .prepare(
        `SELECT from_user_id, to_user_id, status, responded_at
           FROM meal_invites WHERE id <> ?`,
      )
      .all(answeredId) as {
      from_user_id: string;
      to_user_id: string;
      status: string;
      responded_at: number | null;
    }[];
    const pending = invites.filter(
      (row) =>
        (row.from_user_id === a && row.to_user_id === b) ||
        (row.from_user_id === b && row.to_user_id === a),
    );
    expect(pending).toHaveLength(2);
    for (const row of pending) {
      expect(row.status).toBe('expired');
      expect(row.responded_at).toBe(NOW);
    }

    const answered = rig.h.sqlite
      .prepare('SELECT status, responded_at FROM meal_invites WHERE id = ?')
      .get(answeredId) as { status: string; responded_at: number };
    expect(answered).toEqual({ status: 'accepted', responded_at: NOW - 1000 });
  });

  it('lets the freed phone sign up again as a new user', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    await trpcPost(rig, 'me.deleteAccount', { confirm: '刪除' }, cookie);

    const requested = await trpcPost(rig, 'auth.requestOtp', { phone: MARKERS.phone });
    expect(requested.statusCode).toBe(200);

    const otp = await rig.app.inject({
      method: 'GET',
      url: `/api/dev/otp?phone=${encodeURIComponent(MARKERS.phone)}`,
    });
    expect(otp.statusCode).toBe(200);
    const { code } = otp.json<{ code: string }>();

    const verified = await trpcPost(rig, 'auth.verifyOtp', { phone: MARKERS.phone, code });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({ result: { data: { isNew: true } } });

    const user = rig.h.sqlite
      .prepare('SELECT id, status FROM users WHERE phone_e164 = ?')
      .get(MARKERS.phone) as { id: string; status: string };
    expect(user.id).not.toBe(rig.fixture.a);
    expect(user.status).toBe('active');

    const profile = rig.h.sqlite
      .prepare('SELECT display_name, handle FROM profiles WHERE user_id = ?')
      .get(user.id) as { display_name: string; handle: string };
    expect(profile.display_name).toBe('新朋友');
    expect(profile.handle).toMatch(/^u[a-z0-9]+$/);
  });
});

describe('me.deleteAccount presence cleanup', () => {
  it('drops the in-memory presence entry and the session', async () => {
    const h = createTestDb();
    try {
      const fixture = buildAccountFixture(h);
      const clock = createFakeClock(NOW);
      const presence = new PresenceStore({ clock });
      presence.record(fixture.a, {
        lat: 24.956,
        lng: 121.24,
        accuracy: 10,
        heading: null,
        speed: null,
        at: NOW,
        spoofed: false,
      });
      expect(presence.latest(fixture.a)).not.toBeNull();

      const sessions = new DbSessionStore(h, clock);
      const token = sessions.create(fixture.a);
      expect(sessions.lookup(token)).not.toBeNull();

      const cookies: string[] = [];
      const ctx: Context = {
        userId: fixture.a,
        guest: null,
        ip: '127.0.0.1',
        req: { headers: { cookie: `bm_sid=${token}` } } as Context['req'],
        res: {
          setCookie: (name: string, value: string) => {
            cookies.push(`${name}=${value}`);
          },
        } as unknown as Context['res'],
        hub: new EventHub({ clock }),
        h,
        presence,
        clock,
        sessions,
        cookieSecure: false,
      };
      const caller = appRouter.createCaller(ctx);
      await expect(caller.me.deleteAccount({ confirm: '刪除' })).resolves.toEqual({ ok: true });

      expect(presence.latest(fixture.a)).toBeNull();
      expect(sessions.lookup(token)).toBeNull();
      expect(cookies).toContain('bm_sid=');
    } finally {
      if (h.sqlite.open) h.close();
    }
  });
});
