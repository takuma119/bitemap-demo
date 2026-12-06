import { fixedClock, taipeiDay } from '@bitemap/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { buildAccountFixture, FIXTURE_NOW, type AccountFixture } from './fixture';
import { EXPORT_EXCLUSIONS, EXPORT_LINK_COLUMNS, USER_DATA_TABLES, linkValue } from './user-data';

const NOW = FIXTURE_NOW;
const ORIGIN = 'http://127.0.0.1:5181';
const HOST = '127.0.0.1:5181';
const REQUEST_HEADERS = {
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

async function signIn(rig: Rig, userId: string): Promise<string> {
  const response = await rig.app.inject({
    method: 'POST',
    url: '/api/dev/session',
    headers: REQUEST_HEADERS,
    payload: { userId },
  });
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const cookie = cookies.find((value) => value.startsWith('bm_sid='));
  if (cookie === undefined) throw new Error('no session cookie');
  return cookie.split(';')[0] ?? '';
}

/** The expected exported rows, straight from SQL minus the documented secrets. */
function expectedRows(h: DbHandle, table: string, userId: string): Record<string, unknown>[] {
  const columns = EXPORT_LINK_COLUMNS[table] ?? USER_DATA_TABLES[table];
  if (columns === undefined) throw new Error(`no registry entry for ${table}`);
  const where = columns.map((column) => `"${column}" = ?`).join(' OR ');
  const params = columns.map((column) => linkValue(column, userId));
  const rows = h.sqlite.prepare(`SELECT * FROM "${table}" WHERE ${where}`).all(...params) as Record<
    string,
    unknown
  >[];
  const strip = EXPORT_EXCLUSIONS.filter(
    (entry) => entry.table === table && entry.column !== null,
  ).map((entry) => entry.column);
  return rows.map((row) => {
    const copy = { ...row };
    for (const column of strip) {
      if (column !== null) delete copy[column];
    }
    return copy;
  });
}

describe('GET /api/me/export', () => {
  it('requires a session', async () => {
    const rig = makeRig();
    const response = await rig.app.inject({ method: 'GET', url: '/api/me/export' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ statusCode: 401 });
  });

  it('returns a no-store JSON attachment named with the Taipei date', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    const response = await rig.app.inject({
      method: 'GET',
      url: '/api/me/export',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="bitemap-export-${taipeiDay(NOW).replaceAll('-', '')}.json"`,
    );

    const body = response.json<{
      exportedAt: string;
      userId: string;
      tables: Record<string, Record<string, unknown>[]>;
    }>();
    expect(body.userId).toBe(rig.fixture.a);
    expect(body.exportedAt).toBe(new Date(NOW).toISOString());
  });

  it('exports exactly the user-linked rows of every registry table', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    const response = await rig.app.inject({
      method: 'GET',
      url: '/api/me/export',
      headers: { cookie },
    });
    const body = response.json<{ tables: Record<string, Record<string, unknown>[]> }>();

    for (const [table, columns] of Object.entries(USER_DATA_TABLES)) {
      if (columns === undefined) continue;
      const expected = expectedRows(rig.h, table, rig.fixture.a);
      const exported = body.tables[table] ?? [];
      expect(exported, `${table} rows`).toHaveLength(expected.length);
      expect(new Set(exported.map((row) => JSON.stringify(row)))).toEqual(
        new Set(expected.map((row) => JSON.stringify(row))),
      );
    }

    // Tables omitted entirely stay out of the payload.
    for (const exclusion of EXPORT_EXCLUSIONS) {
      if (exclusion.column === null) expect(body.tables[exclusion.table]).toBeUndefined();
    }
  });

  it('exports only my own reports and blocks, never the other side', async () => {
    const rig = makeRig();
    const { a, b } = rig.fixture;
    // The fixture has A report B and B report A, plus both blocks. Point A's
    // own report and block at a third user so B's id can only appear through
    // B's rows, which must never be exported.
    const c = createUserWithProfile(rig.h.sqlite);
    rig.h.sqlite
      .prepare('UPDATE reports SET target_id = ?, target_user_id = ? WHERE reporter_id = ?')
      .run(c, c, a);
    rig.h.sqlite.prepare('UPDATE blocks SET blocked_id = ? WHERE blocker_id = ?').run(c, a);
    const cookie = await signIn(rig, a);
    const response = await rig.app.inject({
      method: 'GET',
      url: '/api/me/export',
      headers: { cookie },
    });
    const body = response.json<{ tables: Record<string, Record<string, unknown>[]> }>();

    const reports = body.tables['reports'] ?? [];
    const blocks = body.tables['blocks'] ?? [];
    expect(reports.length).toBeGreaterThan(0);
    expect(blocks.length).toBeGreaterThan(0);
    expect(reports.every((row) => row['reporter_id'] === a)).toBe(true);
    expect(blocks.every((row) => row['blocker_id'] === a)).toBe(true);
    expect(JSON.stringify(reports)).not.toContain(b);
    expect(JSON.stringify(blocks)).not.toContain(b);
  });

  it('never contains B-only rows or secret columns', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, rig.fixture.a);
    const response = await rig.app.inject({
      method: 'GET',
      url: '/api/me/export',
      headers: { cookie },
    });
    const body = response.json<{ tables: Record<string, Record<string, unknown>[]> }>();
    const raw = JSON.stringify(body);

    for (const secret of ['token_hash', 'code_hash', 'p256dh', '"auth"']) {
      expect(raw).not.toContain(secret);
    }
    for (const table of ['otp_codes']) {
      expect(body.tables[table]).toBeUndefined();
    }

    // Every exported row is A-linked: none may be a B-only row.
    for (const [table, rows] of Object.entries(body.tables)) {
      const expected = new Set(
        expectedRows(rig.h, table, rig.fixture.a).map((row) => JSON.stringify(row)),
      );
      for (const row of rows) expect(expected.has(JSON.stringify(row))).toBe(true);
    }
  });
});
