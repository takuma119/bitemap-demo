import { DAY_MS } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  TOWN_CENTER,
  addCountedVisit,
  addPlace,
  addUser,
  addWebpPhoto,
  closeAdminRigs,
  expectTrpcError,
  makeAdminRig,
  mutateRaw,
  queryRaw,
  readData,
  signIn,
  trpcError,
} from '../trpc/routers/admin.fixture';

afterEach(async () => {
  await closeAdminRigs();
});

describe('WP6.7 auto-hide acceptance tests (§21.4, §21.5, §21.6)', () => {
  describe('places auto-hide', () => {
    it('hides a place on the 3rd distinct not_exist/inappropriate reporter (mixed kinds, no time window) and removes it from get/nearby/search', async () => {
      const rig = makeAdminRig();
      const u1 = addUser(rig.h);
      const u2 = addUser(rig.h);
      const u3 = addUser(rig.h);
      const c1 = await signIn(rig, u1);

      const name = '自動隱藏測試店A';
      const placeId = addPlace(rig.h, { name });

      // 1st distinct user: not_exist
      expect(
        (await mutateRaw(rig, c1, 'places.report', { id: placeId, kind: 'not_exist' })).statusCode,
      ).toBe(200);
      // Same user again with inappropriate -> still only 1 distinct user
      expect(
        (await mutateRaw(rig, c1, 'places.report', { id: placeId, kind: 'inappropriate' }))
          .statusCode,
      ).toBe(200);

      // Advance 30 days (no time window on place reports); sign in fresh sessions
      rig.clock.advance(30 * DAY_MS);
      const c1Later = await signIn(rig, u1);
      const c2Later = await signIn(rig, u2);
      const c3Later = await signIn(rig, u3);

      // 2nd distinct user: inappropriate -> still active
      expect(
        (await mutateRaw(rig, c2Later, 'places.report', { id: placeId, kind: 'inappropriate' }))
          .statusCode,
      ).toBe(200);
      const statusAt2 = rig.h.sqlite
        .prepare('SELECT status FROM places WHERE id = ?')
        .get(placeId) as { status: string };
      expect(statusAt2.status).toBe('active');

      // 3rd distinct user: not_exist -> hidden
      expect(
        (await mutateRaw(rig, c3Later, 'places.report', { id: placeId, kind: 'not_exist' }))
          .statusCode,
      ).toBe(200);
      const statusAt3 = rig.h.sqlite
        .prepare('SELECT status FROM places WHERE id = ?')
        .get(placeId) as { status: string };
      expect(statusAt3.status).toBe('hidden');

      expectTrpcError(await queryRaw(rig, c1Later, 'places.get', { id: placeId }), 'NOT_FOUND');
      const nearby = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, c1Later, 'places.nearby', {
          lat: TOWN_CENTER.lat,
          lng: TOWN_CENTER.lng,
          radiusM: 1000,
        }),
      );
      expect(nearby.items.some((p) => p.id === placeId)).toBe(false);
      const search = readData<{ places: Array<{ id: string }> }>(
        await queryRaw(rig, c1Later, 'places.search', { q: name }),
      );
      expect(search.places.some((p) => p.id === placeId)).toBe(false);
    });

    it('hides in the reverse arrival order (inappropriate first, then not_exist)', async () => {
      const rig = makeAdminRig();
      const users = [addUser(rig.h), addUser(rig.h), addUser(rig.h)];
      const cookies = await Promise.all(users.map((u) => signIn(rig, u)));
      const placeId = addPlace(rig.h, { name: '自動隱藏測試店B' });

      await mutateRaw(rig, cookies[0]!, 'places.report', { id: placeId, kind: 'inappropriate' });
      await mutateRaw(rig, cookies[1]!, 'places.report', { id: placeId, kind: 'not_exist' });
      expect(
        (
          rig.h.sqlite.prepare('SELECT status FROM places WHERE id = ?').get(placeId) as {
            status: string;
          }
        ).status,
      ).toBe('active');

      await mutateRaw(rig, cookies[2]!, 'places.report', { id: placeId, kind: 'inappropriate' });
      expect(
        (
          rig.h.sqlite.prepare('SELECT status FROM places WHERE id = ?').get(placeId) as {
            status: string;
          }
        ).status,
      ).toBe('hidden');
    });

    it('never auto-hides for closed, hours_wrong, duplicate, wrong_location, or other', async () => {
      const rig = makeAdminRig();
      const users = [addUser(rig.h), addUser(rig.h), addUser(rig.h), addUser(rig.h)];
      const cookies = await Promise.all(users.map((u) => signIn(rig, u)));
      const nonHidingKinds = [
        'closed',
        'hours_wrong',
        'duplicate',
        'wrong_location',
        'other',
      ] as const;

      for (const kind of nonHidingKinds) {
        const placeId = addPlace(rig.h, { name: `不隱藏-${kind}` });
        for (const c of cookies) {
          expect((await mutateRaw(rig, c, 'places.report', { id: placeId, kind })).statusCode).toBe(
            200,
          );
        }
        const row = rig.h.sqlite.prepare('SELECT status FROM places WHERE id = ?').get(placeId) as {
          status: string;
        };
        expect(row.status, `${kind} should never auto-hide`).toBe('active');
      }
    });
  });

  describe('comments auto-hide', () => {
    it('hides a comment on the 3rd distinct reporter, counts same reporter once, and rejects visits without a comment', async () => {
      const rig = makeAdminRig();
      const author = addUser(rig.h);
      const u1 = addUser(rig.h);
      const u2 = addUser(rig.h);
      const u3 = addUser(rig.h);
      const cAuthor = await signIn(rig, author);
      const c1 = await signIn(rig, u1);
      const c2 = await signIn(rig, u2);
      const c3 = await signIn(rig, u3);

      const placeId = addPlace(rig.h);
      const visitWithComment = addCountedVisit(rig.h, {
        userId: author,
        placeId,
        comment: '待檢舉評論',
      });
      const visitNoComment = addCountedVisit(rig.h, {
        userId: u1,
        placeId,
        comment: null,
      });

      // Reporting a visit with no comment -> NOT_FOUND or BAD_REQUEST
      const noCommentRes = await mutateRaw(rig, c2, 'safety.reports.create', {
        targetKind: 'comment',
        targetId: visitNoComment,
        reason: 'inappropriate',
      });
      expect(['NOT_FOUND', 'BAD_REQUEST']).toContain(trpcError(noCommentRes).code);

      // u1 reports twice -> counts once
      expect(
        (
          await mutateRaw(rig, c1, 'safety.reports.create', {
            targetKind: 'comment',
            targetId: visitWithComment,
            reason: 'inappropriate',
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await mutateRaw(rig, c1, 'safety.reports.create', {
            targetKind: 'comment',
            targetId: visitWithComment,
            reason: 'harass',
          })
        ).statusCode,
      ).toBe(200);

      // u2 reports -> 2 distinct, still visible
      expect(
        (
          await mutateRaw(rig, c2, 'safety.reports.create', {
            targetKind: 'comment',
            targetId: visitWithComment,
            reason: 'inappropriate',
          })
        ).statusCode,
      ).toBe(200);
      const at2 = rig.h.sqlite
        .prepare('SELECT comment_hidden FROM visits WHERE id = ?')
        .get(visitWithComment) as { comment_hidden: number };
      expect(at2.comment_hidden).toBe(0);
      const listAt2 = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, cAuthor, 'places.comments', { id: placeId }),
      );
      expect(listAt2.items.some((c) => c.id === visitWithComment)).toBe(true);

      // u3 reports -> 3 distinct, hidden
      expect(
        (
          await mutateRaw(rig, c3, 'safety.reports.create', {
            targetKind: 'comment',
            targetId: visitWithComment,
            reason: 'other',
          })
        ).statusCode,
      ).toBe(200);
      const at3 = rig.h.sqlite
        .prepare('SELECT comment_hidden FROM visits WHERE id = ?')
        .get(visitWithComment) as { comment_hidden: number };
      expect(at3.comment_hidden).toBe(1);
      const listAt3 = readData<{ items: Array<{ id: string }> }>(
        await queryRaw(rig, cAuthor, 'places.comments', { id: placeId }),
      );
      expect(listAt3.items.some((c) => c.id === visitWithComment)).toBe(false);
    });
  });

  describe('photos auto-hide regression', () => {
    it('hides a photo on the 3rd distinct reporter', async () => {
      const rig = makeAdminRig();
      const author = addUser(rig.h);
      const reporters = [addUser(rig.h), addUser(rig.h), addUser(rig.h)];
      const cookies = await Promise.all(reporters.map((u) => signIn(rig, u)));
      const placeId = addPlace(rig.h);
      const photoId = await addWebpPhoto(rig, { placeId, userId: author });

      for (const c of cookies) {
        expect(
          (
            await mutateRaw(rig, c, 'safety.reports.create', {
              targetKind: 'photo',
              targetId: photoId,
              reason: 'inappropriate',
            })
          ).statusCode,
        ).toBe(200);
      }

      const row = rig.h.sqlite
        .prepare('SELECT status FROM place_photos WHERE id = ?')
        .get(photoId) as { status: string };
      expect(row.status).toBe('hidden');
    });
  });
});
