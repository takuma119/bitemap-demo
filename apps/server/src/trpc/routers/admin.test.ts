import {
  ADMIN_ERRORS,
  DAY_MS,
  adminDuplicatesOutput,
  adminMergeOutput,
  adminOkOutput,
  adminPlaceStatusOutput,
  adminReportsQueueOutput,
  adminReportsResolveOutput,
  adminUserSchema,
  adminUsersListOutput,
  destination,
  haversineM,
  intentUntilOptions,
  mockStatusSchema,
  type AdminDuplicatesOutput,
  type AdminMergeOutput,
  type AdminPlaceStatusOutput,
  type AdminReportsQueueOutput,
  type AdminReportsResolveOutput,
  type AdminUser,
  type AdminUsersListOutput,
  type MockStatus,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { insertRow } from '../../db/test-fixtures';
import { recomputeTownStats } from '../../stats/job';
import { appRouter } from '../root';
import {
  NOW,
  TOWN_CENTER,
  addCountedVisit,
  addFriend,
  addGuestCookie,
  addMealAtPlace,
  addPlace,
  addUser,
  addWebpPhoto,
  closeAdminRigs,
  expectTrpcError,
  makeAdminRig,
  mutateRaw,
  nextId,
  queryRaw,
  readData,
  signIn,
  townIdFor,
  trpcError,
  type AdminRig,
} from './admin.fixture';

const CONTRACT_ADMIN_PATHS = [
  'admin.reports.queue',
  'admin.reports.resolve',
  'admin.users.list',
  'admin.users.ban',
  'admin.users.unban',
  'admin.places.hide',
  'admin.places.restore',
  'admin.places.merge',
  'admin.places.duplicates',
  'admin.photos.hide',
  'admin.photos.restore',
  'admin.comments.hide',
  'admin.comments.restore',
  'admin.mock.status',
] as const;

function bboxAround(point: { lat: number; lng: number }, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

function listAdminProcedures(): Array<{ path: string; type: 'query' | 'mutation' }> {
  const procedures = appRouter._def.procedures as Record<
    string,
    { _def?: { type?: string } } | undefined
  >;
  const out: Array<{ path: string; type: 'query' | 'mutation' }> = [];
  for (const [path, proc] of Object.entries(procedures)) {
    if (!path.startsWith('admin.')) continue;
    const type = proc?._def?.type === 'mutation' ? 'mutation' : 'query';
    out.push({ path, type });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function placeFkColumns(rig: AdminRig): Array<{ table: string; column: string }> {
  const tables = rig.h.sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  const out: Array<{ table: string; column: string }> = [];
  for (const { name } of tables) {
    const fks = rig.h.sqlite.prepare(`PRAGMA foreign_key_list("${name}")`).all() as Array<{
      table: string;
      from: string;
    }>;
    for (const fk of fks) {
      if (fk.table === 'places') {
        out.push({ table: name, column: fk.from });
      }
    }
  }
  return out;
}

function assertNoFkRefsToDroppedPlace(rig: AdminRig, dropId: string): void {
  const exemptTables = new Set(['place_edits', 'place_reports']);
  for (const { table, column } of placeFkColumns(rig)) {
    if (exemptTables.has(table)) continue;
    const row = rig.h.sqlite
      .prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" = ?`)
      .get(dropId) as { n: number };
    expect(row.n, `${table}.${column} still references dropped place ${dropId}`).toBe(0);
  }
}

function auditRows(rig: AdminRig): Array<{
  id: string;
  actor_id: string | null;
  action: string;
  target: string;
  detail: string;
  created_at: number;
}> {
  return rig.h.sqlite
    .prepare(
      'SELECT id, actor_id, action, target, detail, created_at FROM audit_log ORDER BY rowid ASC',
    )
    .all() as Array<{
    id: string;
    actor_id: string | null;
    action: string;
    target: string;
    detail: string;
    created_at: number;
  }>;
}

afterEach(async () => {
  await closeAdminRigs();
});

describe('admin fixture smoke', () => {
  it('inserts every fixture helper cleanly on a fresh DB', async () => {
    const rig = makeAdminRig();
    const admin = addUser(rig.h, { admin: true, displayName: '管理員' });
    const user = addUser(rig.h, { displayName: '一般用戶' });
    addFriend(rig.h, admin, user);
    const placeId = addPlace(rig.h, { name: '測試拉麵' });
    const visitId = addCountedVisit(rig.h, { userId: user, placeId, comment: '好吃' });
    const photoId = await addWebpPhoto(rig, { placeId, userId: user });
    const guestCookie = addGuestCookie(rig, admin, placeId);

    expect(visitId).toBeTruthy();
    expect(photoId).toBeTruthy();
    expect(guestCookie).toMatch(/^bm_gst=/);
  });
});

describe('WP6.7 admin API acceptance tests', () => {
  describe('1. auth gate (generated)', () => {
    it('enforces 401/403 for anon, guest, user, banned admin, and allows active admin on every admin procedure', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true, displayName: '管理員' });
      const bannedAdmin = addUser(rig.h, {
        admin: true,
        status: 'banned',
        displayName: '停權管理員',
      });
      const regularUser = addUser(rig.h, { displayName: '一般人' });
      const targetUser = addUser(rig.h, { displayName: '目標用戶' });
      const placeA = addPlace(rig.h, { name: '店家 A' });
      const placeB = addPlace(rig.h, { name: '店家 B' });
      const visitId = addCountedVisit(rig.h, {
        userId: regularUser,
        placeId: placeA,
        comment: '評論',
      });
      const photoId = await addWebpPhoto(rig, { placeId: placeA, userId: regularUser });

      const adminCookie = await signIn(rig, admin);
      const bannedAdminCookie = await signIn(rig, bannedAdmin);
      const userCookie = await signIn(rig, regularUser);
      const guestCookie = addGuestCookie(rig, regularUser, placeA);

      const adminProcs = listAdminProcedures();
      expect(adminProcs.length).toBeGreaterThanOrEqual(CONTRACT_ADMIN_PATHS.length);
      const pathSet = new Set(adminProcs.map((p) => p.path));
      for (const expectedPath of CONTRACT_ADMIN_PATHS) {
        expect(pathSet.has(expectedPath), `missing contract path ${expectedPath}`).toBe(true);
      }

      const validInputs: Record<string, unknown> = {
        'admin.reports.queue': {},
        'admin.reports.resolve': { targetKind: 'place', targetId: placeA, action: 'dismiss' },
        'admin.users.list': {},
        'admin.users.ban': { userId: targetUser, reason: 'test' },
        'admin.users.unban': { userId: targetUser },
        'admin.places.hide': { placeId: placeA },
        'admin.places.restore': { placeId: placeA },
        'admin.places.merge': { keepId: placeA, dropId: placeB },
        'admin.places.duplicates': undefined,
        'admin.photos.hide': { photoId },
        'admin.photos.restore': { photoId },
        'admin.comments.hide': { visitId },
        'admin.comments.restore': { visitId },
        'admin.mock.status': undefined,
      };

      const call = (
        cookie: string | null,
        proc: { path: string; type: 'query' | 'mutation' },
        input: unknown,
      ) =>
        proc.type === 'mutation'
          ? mutateRaw(rig, cookie, proc.path, input)
          : queryRaw(rig, cookie, proc.path, input);

      for (const proc of adminProcs) {
        expect(proc.path in validInputs, `add an input for ${proc.path}`).toBe(true);
        const input = validInputs[proc.path];

        const anonRes = await call(null, proc, input);
        expect(anonRes.statusCode, `${proc.path} anon`).toBe(401);

        const guestRes = await call(guestCookie, proc, input);
        expect(guestRes.statusCode, `${proc.path} guest`).toBe(401);

        const userRes = await call(userCookie, proc, input);
        expect(userRes.statusCode, `${proc.path} user`).toBe(403);

        // Auth must win over input validation: empty body for user still 403.
        const userEmptyRes = await call(
          userCookie,
          proc,
          proc.type === 'mutation' ? {} : undefined,
        );
        expect(userEmptyRes.statusCode, `${proc.path} user empty body`).toBe(403);

        const bannedRes = await call(bannedAdminCookie, proc, input);
        expect([401, 403], `${proc.path} banned admin`).toContain(bannedRes.statusCode);

        const adminRes = await call(adminCookie, proc, input);
        expect([401, 403], `${proc.path} active admin`).not.toContain(adminRes.statusCode);
      }
    });
  });

  describe('2. reports queue and pagination', () => {
    it('groups open reports with SQL oracle counts, excludes dismissed, orders by latestAt desc, and paginates', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const adminCookie = await signIn(rig, admin);

      const u1 = addUser(rig.h);
      const u2 = addUser(rig.h);
      const u3 = addUser(rig.h);
      const u4 = addUser(rig.h);
      const u5 = addUser(rig.h);
      const u6 = addUser(rig.h);
      const targetUserX = addUser(rig.h, { displayName: '被檢舉人X' });

      const c1 = await signIn(rig, u1);
      const c2 = await signIn(rig, u2);
      const c3 = await signIn(rig, u3);
      const c4 = await signIn(rig, u4);
      const c5 = await signIn(rig, u5);
      const c6 = await signIn(rig, u6);

      const placeP = addPlace(rig.h, { name: '問題店家P' });
      const placeQ = addPlace(rig.h, { name: '已駁回店家Q' });
      const photoF = await addWebpPhoto(rig, { placeId: placeP, userId: targetUserX });

      // Dismissed report on Q (should not appear in queue)
      insertRow(rig.h.sqlite, 'place_reports', {
        id: nextId(),
        place_id: placeQ,
        user_id: u1,
        kind: 'not_exist',
        note: null,
        status: 'dismissed',
        created_at: rig.clock.now(),
      });

      // U1 reports P twice (not_exist), U2 not_exist, U3 inappropriate
      rig.clock.advance(10_000);
      expect(
        (await mutateRaw(rig, c1, 'places.report', { id: placeP, kind: 'not_exist' })).statusCode,
      ).toBe(200);
      rig.clock.advance(1_000);
      expect(
        (
          await mutateRaw(rig, c1, 'places.report', {
            id: placeP,
            kind: 'not_exist',
            note: 'again',
          })
        ).statusCode,
      ).toBe(200);
      rig.clock.advance(1_000);
      expect(
        (await mutateRaw(rig, c2, 'places.report', { id: placeP, kind: 'not_exist' })).statusCode,
      ).toBe(200);
      rig.clock.advance(1_000);
      expect(
        (await mutateRaw(rig, c3, 'places.report', { id: placeP, kind: 'inappropriate' }))
          .statusCode,
      ).toBe(200);

      // U4, U5 report photo F
      rig.clock.advance(10_000);
      expect(
        (
          await mutateRaw(rig, c4, 'safety.reports.create', {
            targetKind: 'photo',
            targetId: photoF,
            reason: 'inappropriate',
          })
        ).statusCode,
      ).toBe(200);
      rig.clock.advance(1_000);
      expect(
        (
          await mutateRaw(rig, c5, 'safety.reports.create', {
            targetKind: 'photo',
            targetId: photoF,
            reason: 'other',
          })
        ).statusCode,
      ).toBe(200);

      // U6 reports user X (latest)
      rig.clock.advance(10_000);
      expect(
        (
          await mutateRaw(rig, c6, 'safety.reports.create', {
            targetKind: 'user',
            targetId: targetUserX,
            reason: 'harass',
          })
        ).statusCode,
      ).toBe(200);

      const res = await queryRaw(rig, adminCookie, 'admin.reports.queue');
      const data = adminReportsQueueOutput.parse(readData<AdminReportsQueueOutput>(res));

      expect(data.items).toHaveLength(3);
      expect(data.items.map((g) => g.targetId)).toEqual([targetUserX, photoF, placeP]);
      expect(data.items.some((g) => g.targetId === placeQ)).toBe(false);

      // SQL oracle counts
      const oracleP = rig.h.sqlite
        .prepare(
          "SELECT COUNT(DISTINCT user_id) AS n FROM place_reports WHERE place_id = ? AND status = 'open'",
        )
        .get(placeP) as { n: number };
      const oracleF = rig.h.sqlite
        .prepare(
          "SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE target_kind = 'photo' AND target_id = ? AND status = 'open'",
        )
        .get(photoF) as { n: number };

      const groupP = data.items.find((g) => g.targetId === placeP);
      const groupF = data.items.find((g) => g.targetId === photoF);
      expect(groupP?.reporters).toBe(oracleP.n);
      expect(groupP?.reasons).toEqual(expect.arrayContaining(['not_exist', 'inappropriate']));
      expect(groupF?.reporters).toBe(oracleF.n);
      expect(groupF?.href).toBe(`/media/${photoF}.webp`);

      // Ordered by latestAt desc
      for (let i = 1; i < data.items.length; i += 1) {
        expect(data.items[i - 1]!.latestAt).toBeGreaterThanOrEqual(data.items[i]!.latestAt);
      }
    });

    it('paginates 60 reported targets with limit 50 -> 50 + 10, union = 60, no duplicates', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const adminCookie = await signIn(rig, admin);
      const reporter = addUser(rig.h);

      const targetIds: string[] = [];
      for (let i = 0; i < 60; i += 1) {
        const p = addPlace(rig.h, { name: `分頁店家 ${i}` });
        targetIds.push(p);
        rig.clock.advance(1_000);
        insertRow(rig.h.sqlite, 'place_reports', {
          id: nextId(),
          place_id: p,
          user_id: reporter,
          kind: 'other',
          note: null,
          status: 'open',
          created_at: rig.clock.now(),
        });
      }

      const page1 = adminReportsQueueOutput.parse(
        readData<AdminReportsQueueOutput>(
          await queryRaw(rig, adminCookie, 'admin.reports.queue', { limit: 50 }),
        ),
      );
      expect(page1.items).toHaveLength(50);
      expect(page1.nextCursor).not.toBeNull();

      const page2 = adminReportsQueueOutput.parse(
        readData<AdminReportsQueueOutput>(
          await queryRaw(rig, adminCookie, 'admin.reports.queue', {
            limit: 50,
            cursor: page1.nextCursor ?? undefined,
          }),
        ),
      );
      expect(page2.items).toHaveLength(10);
      expect(page2.nextCursor).toBeNull();

      const seen = new Set([...page1.items, ...page2.items].map((i) => i.targetId));
      expect(seen.size).toBe(60);
      for (const id of targetIds) {
        expect(seen.has(id)).toBe(true);
      }
    });
  });

  describe('3. resolve', () => {
    it('dismisses place reports, actions photo reports with resolver/resolved_at, and leaves other targets untouched', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const adminCookie = await signIn(rig, admin);

      const u1 = addUser(rig.h);
      const u2 = addUser(rig.h);
      const c1 = await signIn(rig, u1);
      const c2 = await signIn(rig, u2);

      const placeP = addPlace(rig.h, { name: '待處理店P' });
      const otherPlace = addPlace(rig.h, { name: '其他店' });
      const photoF = await addWebpPhoto(rig, { placeId: placeP, userId: u1 });

      await mutateRaw(rig, c1, 'places.report', { id: placeP, kind: 'not_exist' });
      await mutateRaw(rig, c2, 'places.report', { id: placeP, kind: 'inappropriate' });
      await mutateRaw(rig, c1, 'places.report', { id: otherPlace, kind: 'other' });
      await mutateRaw(rig, c2, 'safety.reports.create', {
        targetKind: 'photo',
        targetId: photoF,
        reason: 'inappropriate',
      });

      const otherBefore = rig.h.sqlite
        .prepare('SELECT * FROM place_reports WHERE place_id = ?')
        .all(otherPlace);
      const openCountP = (
        rig.h.sqlite
          .prepare("SELECT COUNT(*) AS n FROM place_reports WHERE place_id = ? AND status = 'open'")
          .get(placeP) as { n: number }
      ).n;

      const res1 = adminReportsResolveOutput.parse(
        readData<AdminReportsResolveOutput>(
          await mutateRaw(rig, adminCookie, 'admin.reports.resolve', {
            targetKind: 'place',
            targetId: placeP,
            action: 'dismiss',
          }),
        ),
      );
      expect(res1.closed).toBe(openCountP);

      const statusesP = (
        rig.h.sqlite
          .prepare('SELECT status FROM place_reports WHERE place_id = ?')
          .all(placeP) as Array<{ status: string }>
      ).map((r) => r.status);
      expect(statusesP.every((s) => s === 'dismissed')).toBe(true);

      const queueAfterP = readData<AdminReportsQueueOutput>(
        await queryRaw(rig, adminCookie, 'admin.reports.queue'),
      );
      expect(queueAfterP.items.some((g) => g.targetId === placeP)).toBe(false);

      const res2 = adminReportsResolveOutput.parse(
        readData<AdminReportsResolveOutput>(
          await mutateRaw(rig, adminCookie, 'admin.reports.resolve', {
            targetKind: 'place',
            targetId: placeP,
            action: 'dismiss',
          }),
        ),
      );
      expect(res2.closed).toBe(0);

      // Action photo F
      const resF = adminReportsResolveOutput.parse(
        readData<AdminReportsResolveOutput>(
          await mutateRaw(rig, adminCookie, 'admin.reports.resolve', {
            targetKind: 'photo',
            targetId: photoF,
            action: 'actioned',
          }),
        ),
      );
      expect(resF.closed).toBe(1);

      const photoReport = rig.h.sqlite
        .prepare(
          "SELECT status, resolver_id, resolved_at FROM reports WHERE target_kind = 'photo' AND target_id = ?",
        )
        .get(photoF) as { status: string; resolver_id: string | null; resolved_at: number | null };
      expect(photoReport.status).toBe('actioned');
      expect(photoReport.resolver_id).toBe(admin);
      expect(photoReport.resolved_at).not.toBeNull();

      // Other target untouched
      const otherAfter = rig.h.sqlite
        .prepare('SELECT * FROM place_reports WHERE place_id = ?')
        .all(otherPlace);
      expect(otherAfter).toEqual(otherBefore);
    });
  });

  describe('4. ban / unban and users.list', () => {
    it('bans user, revokes sessions, blocks OTP, ends intent & presence, unbans, and supports users.list filters', async () => {
      const rig = makeAdminRig({ otpFixedCode: '654321' });
      const admin = addUser(rig.h, { admin: true, displayName: '主管理員' });
      const otherAdmin = addUser(rig.h, { admin: true, displayName: '副管理員' });
      const userX = addUser(rig.h, { displayName: '愛吃拉麵的阿明', phone: '+886912345678' });
      const friend = addUser(rig.h, { displayName: '好友小華' });
      addFriend(rig.h, userX, friend);

      const adminCookie = await signIn(rig, admin);
      const xCookie = await signIn(rig, userX);
      const friendCookie = await signIn(rig, friend);

      // X reports presence and starts an intent
      expect(
        (
          await mutateRaw(rig, xCookie, 'presence.update', {
            ...TOWN_CENTER,
            accuracy: 10,
            at: rig.clock.now(),
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await mutateRaw(rig, xCookie, 'intents.upsert', {
            foodKey: 'ramen',
            untilAt: intentUntilOptions(rig.clock.now())[0]!,
            seats: 2,
            audience: 'friends',
          })
        ).statusCode,
      ).toBe(200);

      // Friend reports presence and sees X before ban
      await mutateRaw(rig, friendCookie, 'presence.update', {
        ...TOWN_CENTER,
        accuracy: 10,
        at: rig.clock.now(),
      });
      const snapBefore = readData<PresenceSnapshotOutput>(
        await queryRaw(rig, friendCookie, 'presence.snapshot', {
          bbox: bboxAround(TOWN_CENTER),
        }),
      );
      expect(snapBefore.friends.some((f) => f.userId === userX)).toBe(true);

      // Create an open report targeting X so openReports oracle is non-zero
      await mutateRaw(rig, friendCookie, 'safety.reports.create', {
        targetKind: 'user',
        targetId: userX,
        reason: 'harass',
      });

      // Ban X
      const banned = adminUserSchema.parse(
        readData<AdminUser>(
          await mutateRaw(rig, adminCookie, 'admin.users.ban', {
            userId: userX,
            reason: '違規測試',
          }),
        ),
      );
      expect(banned.status).toBe('banned');

      const dbStatus = rig.h.sqlite.prepare('SELECT status FROM users WHERE id = ?').get(userX) as {
        status: string;
      };
      expect(dbStatus.status).toBe('banned');

      const sessCount = (
        rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userX) as {
          n: number;
        }
      ).n;
      expect(sessCount).toBe(0);

      // X's old cookie gets 401 on userProcedure
      const meRes = await queryRaw(rig, xCookie, 'me.get');
      expect(meRes.statusCode).toBe(401);

      // OTP login fails with FORBIDDEN ACCOUNT_DISABLED
      await mutateRaw(rig, null, 'auth.requestOtp', { phone: '0912345678' });
      const verifyBanned = await mutateRaw(rig, null, 'auth.verifyOtp', {
        phone: '0912345678',
        code: '654321',
      });
      expectTrpcError(verifyBanned, 'FORBIDDEN', 'ACCOUNT_DISABLED');

      // X's active intent is ended and X disappears from friend's presence snapshot
      const activeIntents = (
        rig.h.sqlite
          .prepare('SELECT COUNT(*) AS n FROM intents WHERE user_id = ? AND ended_at IS NULL')
          .get(userX) as { n: number }
      ).n;
      expect(activeIntents).toBe(0);

      const snapAfter = readData<PresenceSnapshotOutput>(
        await queryRaw(rig, friendCookie, 'presence.snapshot', {
          bbox: bboxAround(TOWN_CENTER),
        }),
      );
      expect(snapAfter.friends.some((f) => f.userId === userX)).toBe(false);

      // users.list filters + openReports oracle
      const oracleOpenReports = (
        rig.h.sqlite
          .prepare("SELECT COUNT(*) AS n FROM reports WHERE target_user_id = ? AND status = 'open'")
          .get(userX) as { n: number }
      ).n;

      const bannedList = adminUsersListOutput.parse(
        readData<AdminUsersListOutput>(
          await queryRaw(rig, adminCookie, 'admin.users.list', { status: 'banned' }),
        ),
      );
      const foundBanned = bannedList.items.find((u) => u.id === userX);
      expect(foundBanned).toBeDefined();
      expect(foundBanned?.openReports).toBe(oracleOpenReports);

      const byName = readData<AdminUsersListOutput>(
        await queryRaw(rig, adminCookie, 'admin.users.list', { q: '阿明' }),
      );
      expect(byName.items.some((u) => u.id === userX)).toBe(true);

      const byId = readData<AdminUsersListOutput>(
        await queryRaw(rig, adminCookie, 'admin.users.list', { q: userX }),
      );
      expect(byId.items.some((u) => u.id === userX)).toBe(true);

      // Error cases
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.users.ban', { userId: admin }),
        'BAD_REQUEST',
        ADMIN_ERRORS['cannot-ban-self'],
      );
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.users.ban', { userId: otherAdmin }),
        'FORBIDDEN',
        ADMIN_ERRORS['cannot-ban-admin'],
      );
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.users.ban', { userId: nextId() }),
        'NOT_FOUND',
      );

      // Unban -> active & can sign in again with fresh OTP
      const unbanned = adminUserSchema.parse(
        readData<AdminUser>(
          await mutateRaw(rig, adminCookie, 'admin.users.unban', { userId: userX }),
        ),
      );
      expect(unbanned.status).toBe('active');

      rig.clock.advance(2 * 60_000);
      expect(
        (await mutateRaw(rig, null, 'auth.requestOtp', { phone: '0912345678' })).statusCode,
      ).toBe(200);
      expect(
        (await mutateRaw(rig, null, 'auth.verifyOtp', { phone: '0912345678', code: '654321' }))
          .statusCode,
      ).toBe(200);
    });
  });

  describe('5. places hide / restore', () => {
    it('hides from get/nearby/search, restores and dismisses open reports, rejects restoring non-hidden', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const u1 = addUser(rig.h);
      const u2 = addUser(rig.h);
      const u3 = addUser(rig.h);
      const adminCookie = await signIn(rig, admin);
      const c1 = await signIn(rig, u1);
      const c2 = await signIn(rig, u2);
      const c3 = await signIn(rig, u3);

      const placeName = '獨一無二隱藏拉麵店';
      const placeId = addPlace(rig.h, { name: placeName });

      // Add 2 open reports before hiding
      await mutateRaw(rig, c1, 'places.report', { id: placeId, kind: 'not_exist' });
      await mutateRaw(rig, c2, 'places.report', { id: placeId, kind: 'inappropriate' });

      const hidden = adminPlaceStatusOutput.parse(
        readData<AdminPlaceStatusOutput>(
          await mutateRaw(rig, adminCookie, 'admin.places.hide', { placeId }),
        ),
      );
      expect(hidden.status).toBe('hidden');

      expectTrpcError(await queryRaw(rig, c1, 'places.get', { id: placeId }), 'NOT_FOUND');

      const nearbyHidden = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.nearby', {
          lat: TOWN_CENTER.lat,
          lng: TOWN_CENTER.lng,
          radiusM: 1000,
        }),
      );
      expect(nearbyHidden.items.some((p) => p.id === placeId)).toBe(false);

      const searchHidden = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.search', { q: placeName }),
      );
      expect(searchHidden.items.some((p) => p.id === placeId)).toBe(false);

      // Restore
      const restored = adminPlaceStatusOutput.parse(
        readData<AdminPlaceStatusOutput>(
          await mutateRaw(rig, adminCookie, 'admin.places.restore', { placeId }),
        ),
      );
      expect(restored.status).toBe('active');

      // Visible again in all three
      expect((await queryRaw(rig, c1, 'places.get', { id: placeId })).statusCode).toBe(200);
      const nearbyRestored = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.nearby', {
          lat: TOWN_CENTER.lat,
          lng: TOWN_CENTER.lng,
          radiusM: 1000,
        }),
      );
      expect(nearbyRestored.items.some((p) => p.id === placeId)).toBe(true);
      const searchRestored = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.search', { q: placeName }),
      );
      expect(searchRestored.items.some((p) => p.id === placeId)).toBe(true);

      // Restoring a non-hidden place -> not-hidden
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.places.restore', { placeId }),
        'BAD_REQUEST',
        ADMIN_ERRORS['not-hidden'],
      );

      // One more report after restore does not re-hide it (prior reports were dismissed)
      await mutateRaw(rig, c3, 'places.report', { id: placeId, kind: 'not_exist' });
      const statusAfter = rig.h.sqlite
        .prepare('SELECT status FROM places WHERE id = ?')
        .get(placeId) as { status: string };
      expect(statusAfter.status).toBe('active');
    });
  });

  describe('6. photos hide / restore', () => {
    it('hides photo from /media and places.photos, restores and dismisses open reports', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const u1 = addUser(rig.h);
      const adminCookie = await signIn(rig, admin);
      const c1 = await signIn(rig, u1);

      const placeId = addPlace(rig.h);
      const photoId = await addWebpPhoto(rig, { placeId, userId: u1 });
      await mutateRaw(rig, c1, 'safety.reports.create', {
        targetKind: 'photo',
        targetId: photoId,
        reason: 'inappropriate',
      });

      // Restore of visible photo -> not-hidden
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.photos.restore', { photoId }),
        'BAD_REQUEST',
        ADMIN_ERRORS['not-hidden'],
      );

      // Hide
      adminOkOutput.parse(
        readData(await mutateRaw(rig, adminCookie, 'admin.photos.hide', { photoId })),
      );
      const mediaHidden = await rig.app.inject({ method: 'GET', url: `/media/${photoId}.webp` });
      expect(mediaHidden.statusCode).toBe(404);

      const photosHidden = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.photos', { placeId }),
      );
      expect(photosHidden.items.some((p) => p.id === photoId)).toBe(false);

      // Restore
      adminOkOutput.parse(
        readData(await mutateRaw(rig, adminCookie, 'admin.photos.restore', { photoId })),
      );
      const mediaRestored = await rig.app.inject({ method: 'GET', url: `/media/${photoId}.webp` });
      expect(mediaRestored.statusCode).toBe(200);
      expect(mediaRestored.headers['content-type']).toContain('image/webp');

      const photosRestored = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1, 'places.photos', { placeId }),
      );
      expect(photosRestored.items.some((p) => p.id === photoId)).toBe(true);

      const openPhotoReports = (
        rig.h.sqlite
          .prepare(
            "SELECT COUNT(*) AS n FROM reports WHERE target_kind = 'photo' AND target_id = ? AND status = 'open'",
          )
          .get(photoId) as { n: number }
      ).n;
      expect(openPhotoReports).toBe(0);
    });
  });

  describe('7. comments hide / restore', () => {
    it('hides comment from places.comments, restores it, and dismisses open comment reports', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const author = addUser(rig.h);
      const reporter = addUser(rig.h);
      const adminCookie = await signIn(rig, admin);
      const authorCookie = await signIn(rig, author);
      const reporterCookie = await signIn(rig, reporter);

      const placeId = addPlace(rig.h);
      const visitId = addCountedVisit(rig.h, {
        userId: author,
        placeId,
        comment: '湯頭超濃郁',
      });

      await mutateRaw(rig, reporterCookie, 'safety.reports.create', {
        targetKind: 'comment',
        targetId: visitId,
        reason: 'inappropriate',
      });

      adminOkOutput.parse(
        readData(await mutateRaw(rig, adminCookie, 'admin.comments.hide', { visitId })),
      );
      const hiddenFlag = rig.h.sqlite
        .prepare('SELECT comment_hidden FROM visits WHERE id = ?')
        .get(visitId) as { comment_hidden: number };
      expect(hiddenFlag.comment_hidden).toBe(1);

      const commentsHidden = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, authorCookie, 'places.comments', { placeId }),
      );
      expect(commentsHidden.items.some((c) => c.id === visitId)).toBe(false);

      adminOkOutput.parse(
        readData(await mutateRaw(rig, adminCookie, 'admin.comments.restore', { visitId })),
      );
      const commentsRestored = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, authorCookie, 'places.comments', { placeId }),
      );
      expect(commentsRestored.items.some((c) => c.id === visitId)).toBe(true);

      const openCommentReports = (
        rig.h.sqlite
          .prepare(
            "SELECT COUNT(*) AS n FROM reports WHERE target_kind = 'comment' AND target_id = ? AND status = 'open'",
          )
          .get(visitId) as { n: number }
      ).n;
      expect(openCommentReports).toBe(0);
    });
  });

  describe('8. merge and concurrent race', () => {
    it('merges dropId into keepId, preserves FK oracle, conservation, stats, and handles errors', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const userA = addUser(rig.h, { displayName: '用戶A' });
      const userB = addUser(rig.h, { displayName: '用戶B' });
      const adminCookie = await signIn(rig, admin);
      const cookieA = await signIn(rig, userA);

      const keepId = addPlace(rig.h, { name: '保留拉麵店' });
      const dropId = addPlace(rig.h, { name: '重複拉麵店' });

      // Visits by A and B at both places (different days so unique index allows moving)
      const vAK = addCountedVisit(rig.h, { userId: userA, placeId: keepId, at: NOW - 3 * DAY_MS });
      const vBK = addCountedVisit(rig.h, { userId: userB, placeId: keepId, at: NOW - 3 * DAY_MS });
      const vAD = addCountedVisit(rig.h, {
        userId: userA,
        placeId: dropId,
        at: NOW - 1 * DAY_MS,
        comment: '好吃',
      });
      const vBD = addCountedVisit(rig.h, { userId: userB, placeId: dropId, at: NOW - 1 * DAY_MS });

      // Favourites: A on both, B on D only
      insertRow(rig.h.sqlite, 'favorites', { user_id: userA, place_id: keepId, created_at: NOW });
      insertRow(rig.h.sqlite, 'favorites', { user_id: userA, place_id: dropId, created_at: NOW });
      insertRow(rig.h.sqlite, 'favorites', { user_id: userB, place_id: dropId, created_at: NOW });

      // Tag votes: A votes same tag on both, B on D
      insertRow(rig.h.sqlite, 'place_tag_votes', {
        place_id: keepId,
        tag_key: 'solo_ok',
        user_id: userA,
        created_at: NOW,
      });
      insertRow(rig.h.sqlite, 'place_tag_votes', {
        place_id: dropId,
        tag_key: 'solo_ok',
        user_id: userA,
        created_at: NOW,
      });
      insertRow(rig.h.sqlite, 'place_tag_votes', {
        place_id: dropId,
        tag_key: 'no_queue',
        user_id: userB,
        created_at: NOW,
      });

      // Visible photo on D
      const photoD = await addWebpPhoto(rig, { placeId: dropId, userId: userA });

      // Decided meal pointing at D
      addMealAtPlace(rig.h, { hostUserId: userA, placeId: dropId, at: NOW });

      // Open duplicate reports on D and K
      await mutateRaw(rig, cookieA, 'places.report', { id: dropId, kind: 'duplicate' });
      await mutateRaw(rig, cookieA, 'places.report', { id: keepId, kind: 'duplicate' });

      // Oracle counts before merge
      const visitsBeforeK = (
        rig.h.sqlite.prepare('SELECT id FROM visits WHERE place_id = ?').all(keepId) as Array<{
          id: string;
        }>
      ).map((r) => r.id);
      const visitsBeforeD = (
        rig.h.sqlite.prepare('SELECT id FROM visits WHERE place_id = ?').all(dropId) as Array<{
          id: string;
        }>
      ).map((r) => r.id);

      const merged = adminMergeOutput.parse(
        readData<AdminMergeOutput>(
          await mutateRaw(rig, adminCookie, 'admin.places.merge', { keepId, dropId }),
        ),
      );
      expect(merged.keepId).toBe(keepId);

      // FK oracle: no non-exempt FK references dropId
      assertNoFkRefsToDroppedPlace(rig, dropId);

      // Conservation
      const visitsAfterK = (
        rig.h.sqlite.prepare('SELECT id FROM visits WHERE place_id = ?').all(keepId) as Array<{
          id: string;
        }>
      ).map((r) => r.id);
      expect(new Set(visitsAfterK)).toEqual(new Set([...visitsBeforeK, ...visitsBeforeD]));
      expect(visitsAfterK).toContain(vAK);
      expect(visitsAfterK).toContain(vBK);
      expect(visitsAfterK).toContain(vAD);
      expect(visitsAfterK).toContain(vBD);

      const favUsersK = (
        rig.h.sqlite
          .prepare('SELECT user_id FROM favorites WHERE place_id = ?')
          .all(keepId) as Array<{
          user_id: string;
        }>
      ).map((r) => r.user_id);
      expect(new Set(favUsersK)).toEqual(new Set([userA, userB]));
      expect(favUsersK).toHaveLength(2);

      const tagsK = (
        rig.h.sqlite
          .prepare('SELECT user_id, tag_key FROM place_tag_votes WHERE place_id = ?')
          .all(keepId) as Array<{ user_id: string; tag_key: string }>
      ).map((r) => `${r.user_id}:${r.tag_key}`);
      expect(new Set(tagsK)).toEqual(new Set([`${userA}:solo_ok`, `${userB}:no_queue`]));

      const photoAfter = rig.h.sqlite
        .prepare('SELECT place_id FROM place_photos WHERE id = ?')
        .get(photoD) as { place_id: string };
      expect(photoAfter.place_id).toBe(keepId);

      expect(merged.moved.visits).toBe(visitsBeforeD.length);
      expect(merged.moved.place_photos).toBe(1);

      // D is deleted and NOT_FOUND via places.get
      const dropRow = rig.h.sqlite
        .prepare('SELECT status FROM places WHERE id = ?')
        .get(dropId) as { status: string };
      expect(dropRow.status).toBe('deleted');
      expectTrpcError(await queryRaw(rig, cookieA, 'places.get', { id: dropId }), 'NOT_FOUND');

      // Open duplicate reports on D and K are done
      const openDup = (
        rig.h.sqlite
          .prepare(
            "SELECT COUNT(*) AS n FROM place_reports WHERE place_id IN (?, ?) AND kind = 'duplicate' AND status = 'open'",
          )
          .get(keepId, dropId) as { n: number }
      ).n;
      expect(openDup).toBe(0);

      // Stats oracle: compare K's place_stats before/after calling recomputeTownStats
      const statsAfterMerge = rig.h.sqlite
        .prepare(
          'SELECT visitors_180d, returners_180d, revisit_rate, score, stamps_7d, solo_share FROM place_stats WHERE place_id = ?',
        )
        .get(keepId);
      recomputeTownStats(rig.h, townIdFor(rig.h), rig.clock.now(), { includeMock: true });
      const statsRecomputed = rig.h.sqlite
        .prepare(
          'SELECT visitors_180d, returners_180d, revisit_rate, score, stamps_7d, solo_share FROM place_stats WHERE place_id = ?',
        )
        .get(keepId);
      expect(statsAfterMerge).toEqual(statsRecomputed);

      // Error cases
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.places.merge', { keepId, dropId: keepId }),
        'BAD_REQUEST',
        ADMIN_ERRORS['same-place'],
      );
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.places.merge', { keepId, dropId }),
        'BAD_REQUEST',
        ADMIN_ERRORS['place-not-active'],
      );
      expectTrpcError(
        await mutateRaw(rig, adminCookie, 'admin.places.merge', { keepId, dropId: nextId() }),
        'NOT_FOUND',
      );
    });

    it('concurrent merge race: two admins merging the same pair -> exactly one succeeds, other gets place-not-active', async () => {
      const rig = makeAdminRig();
      const admin1 = addUser(rig.h, { admin: true });
      const admin2 = addUser(rig.h, { admin: true });
      const c1 = await signIn(rig, admin1);
      const c2 = await signIn(rig, admin2);

      const keepId = addPlace(rig.h, { name: '競態保留店' });
      const dropId = addPlace(rig.h, { name: '競態刪除店' });

      const [r1, r2] = await Promise.all([
        mutateRaw(rig, c1, 'admin.places.merge', { keepId, dropId }),
        mutateRaw(rig, c2, 'admin.places.merge', { keepId, dropId }),
      ]);

      const successes = [r1, r2].filter((r) => r.statusCode === 200);
      const failures = [r1, r2].filter((r) => r.statusCode !== 200);
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect(trpcError(failures[0]!).message).toBe(ADMIN_ERRORS['place-not-active']);
      assertNoFkRefsToDroppedPlace(rig, dropId);
    });
  });

  describe('9. duplicates', () => {
    it('lists open duplicate report with active same-name candidate within 80 m and excludes 120 m away', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const reporter = addUser(rig.h);
      const adminCookie = await signIn(rig, admin);
      const reporterCookie = await signIn(rig, reporter);

      const nearCoord = destination(TOWN_CENTER, 90, 50);
      const farCoord = destination(TOWN_CENTER, 90, 120);

      const placeP = addPlace(rig.h, {
        name: '巷口咖哩',
        lat: TOWN_CENTER.lat,
        lng: TOWN_CENTER.lng,
      });
      const nearSame = addPlace(rig.h, {
        name: '巷口咖哩',
        lat: nearCoord.lat,
        lng: nearCoord.lng,
      });
      const farSame = addPlace(rig.h, { name: '巷口咖哩', lat: farCoord.lat, lng: farCoord.lng });

      await mutateRaw(rig, reporterCookie, 'places.report', { id: placeP, kind: 'duplicate' });

      const groups = adminDuplicatesOutput.parse(
        readData<AdminDuplicatesOutput>(
          await queryRaw(rig, adminCookie, 'admin.places.duplicates'),
        ),
      );
      const groupP = groups.find((g) => g.placeId === placeP);
      expect(groupP).toBeDefined();
      const cand = groupP?.candidates.find((c) => c.placeId === nearSame);
      expect(cand).toBeDefined();

      const expectedM = Math.round(haversineM(TOWN_CENTER, nearCoord));
      expect(Math.abs((cand?.distanceM ?? -999) - expectedM)).toBeLessThanOrEqual(1);
      expect(groupP?.candidates.some((c) => c.placeId === farSame)).toBe(false);
    });
  });

  describe('10. audit log', () => {
    it('records one audit_log row per admin mutation and none for admin queries', async () => {
      const rig = makeAdminRig();
      const admin = addUser(rig.h, { admin: true });
      const targetUser = addUser(rig.h);
      const adminCookie = await signIn(rig, admin);

      // Queries add no audit rows
      readData(await queryRaw(rig, adminCookie, 'admin.reports.queue'));
      readData(await queryRaw(rig, adminCookie, 'admin.users.list'));
      readData(await queryRaw(rig, adminCookie, 'admin.places.duplicates'));
      readData(await queryRaw(rig, adminCookie, 'admin.mock.status'));
      expect(auditRows(rig)).toHaveLength(0);

      // Mutation adds exactly one row
      readData(
        await mutateRaw(rig, adminCookie, 'admin.users.ban', {
          userId: targetUser,
          reason: 'audit',
        }),
      );
      const rows = auditRows(rig);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.actor_id).toBe(admin);
      expect(rows[0]!.action).toContain('users.ban');
      expect(rows[0]!.target).toContain(targetUser);
      expect(() => JSON.parse(rows[0]!.detail) as unknown).not.toThrow();
    });
  });

  describe('11. mock.status', () => {
    it('returns mockStatusSchema-valid output with SQL oracle counts and reflects buildApp mockWorld', async () => {
      const rig = makeAdminRig({ mockWorld: false });
      const admin = addUser(rig.h, { admin: true });
      addUser(rig.h, { isMock: true });
      const adminCookie = await signIn(rig, admin);

      const status = mockStatusSchema.parse(
        readData<MockStatus>(await queryRaw(rig, adminCookie, 'admin.mock.status')),
      );
      expect(status.mockWorld).toBe(false);

      const oracleMockUsers = (
        rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE is_mock = 1').get() as {
          n: number;
        }
      ).n;
      expect(status.counts.users.mock).toBe(oracleMockUsers);
    });
  });
});
