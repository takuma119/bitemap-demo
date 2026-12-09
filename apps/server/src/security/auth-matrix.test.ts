import { afterEach, describe, expect, it } from 'vitest';

import { insertRow } from '../db/test-fixtures';
import { dmKey, pairKey } from '../social/relations';
import { appRouter } from '../trpc/root';
import { EXPECTED_AUTH, type AuthLevel } from './auth-levels';
import {
  closeSecurityRigs,
  createGuestForMeal,
  createUser,
  insertTestMeal,
  insertTestPlace,
  makeSecurityRig,
  makeTinyWebp,
  nextSecId,
  trpcMutate,
  trpcQuery,
} from './security-rig.fixture';

type ProcedureMeta = { _def: { type: 'query' | 'mutation' | 'subscription' } };

const ALL_PROCEDURES = appRouter._def.procedures as unknown as Record<string, ProcedureMeta>;

describe('WP6.4 authorisation matrix', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('EXPECTED_AUTH covers appRouter._def.procedures with exact key parity', () => {
    const actual = Object.keys(ALL_PROCEDURES).sort();
    const expected = Object.keys(EXPECTED_AUTH).sort();
    const missing = actual.filter((k) => !(k in EXPECTED_AUTH));
    const stale = expected.filter((k) => !(k in ALL_PROCEDURES));
    expect(missing, `procedures missing from EXPECTED_AUTH: ${missing.join(', ')}`).toEqual([]);
    expect(stale, `stale entries in EXPECTED_AUTH: ${stale.join(', ')}`).toEqual([]);
  });

  it('enforces auth level for every procedure × caller (anon, guest, user, banned, admin)', async () => {
    const rig = makeSecurityRig();
    const host = createUser(rig, { displayName: '房主' });
    const { mealId, conversationId } = insertTestMeal(rig, host.userId);
    const guest = createGuestForMeal(rig, mealId, conversationId);
    const regularUser = createUser(rig, { displayName: '一般用戶' });
    const adminUser = createUser(rig, { role: 'admin', displayName: '管理員' });

    // Banned user: signed in while active, then banned in DB (old cookie).
    const bannedUser = createUser(rig, { displayName: '被停權用戶' });
    rig.h.sqlite.prepare("UPDATE users SET status = 'banned' WHERE id = ?").run(bannedUser.userId);

    type CallerKind = 'anonymous' | 'guest' | 'user' | 'banned' | 'admin';
    const callers: Record<CallerKind, string | undefined> = {
      anonymous: undefined,
      guest: guest.cookie,
      user: regularUser.cookie,
      banned: bannedUser.cookie,
      admin: adminUser.cookie,
    };

    const assertCell = (path: string, level: AuthLevel, caller: CallerKind, status: number) => {
      const msg = `${path} (expected=${level}) as ${caller} returned HTTP ${status}`;
      if (level === 'public') {
        expect.soft(status, msg).not.toBe(401);
        expect.soft(status, msg).not.toBe(403);
        return;
      }
      if (caller === 'anonymous' || caller === 'banned') {
        expect.soft(status, msg).toBe(401);
        return;
      }
      if (level === 'guestOrUser') {
        expect.soft(status, msg).not.toBe(401);
        expect.soft(status, msg).not.toBe(403);
        return;
      }
      if (level === 'user') {
        if (caller === 'guest') {
          expect.soft(status, msg).toBe(401);
        } else {
          expect.soft(status, msg).not.toBe(401);
          expect.soft(status, msg).not.toBe(403);
        }
        return;
      }
      // level === 'admin'
      if (caller === 'guest') {
        expect.soft(status, msg).toBe(401);
      } else if (caller === 'user') {
        expect.soft(status, msg).toBe(403);
      } else {
        expect.soft(status, msg).not.toBe(401);
        expect.soft(status, msg).not.toBe(403);
      }
    };

    for (const path of Object.keys(ALL_PROCEDURES).sort()) {
      const proc = ALL_PROCEDURES[path];
      const level = EXPECTED_AUTH[path];
      if (proc === undefined || level === undefined) continue;

      if (proc._def.type === 'subscription') {
        // SSE subscription: anonymous and banned must get 401 before the stream opens.
        for (const caller of ['anonymous', 'banned'] as const) {
          const res = await trpcQuery(rig.app, path, undefined, { cookie: callers[caller] });
          assertCell(path, level, caller, res.statusCode);
        }
        continue;
      }

      for (const caller of ['anonymous', 'guest', 'user', 'banned', 'admin'] as const) {
        // Use a disposable session for auth.logout so the shared cookies stay valid.
        let cookie = callers[caller];
        if (path === 'auth.logout' && (caller === 'user' || caller === 'admin')) {
          const disposable = createUser(rig, { role: caller === 'admin' ? 'admin' : 'user' });
          cookie = disposable.cookie;
        }

        const res =
          proc._def.type === 'query'
            ? await trpcQuery(rig.app, path, undefined, { cookie })
            : await trpcMutate(rig.app, path, {}, { cookie });

        assertCell(path, level, caller, res.statusCode);
      }
    }
  }, 60_000);

  describe('object-level authorisation (IDOR spot checks)', () => {
    it('blocks non-member B from reading or mutating A private meal', async () => {
      const rig = makeSecurityRig();
      const userA = createUser(rig, { displayName: '用戶A' });
      const userB = createUser(rig, { displayName: '用戶B' });
      const placeId = insertTestPlace(rig, { createdBy: userA.userId });
      const { mealId } = insertTestMeal(rig, userA.userId, { openToNearby: false });

      const queries: Array<[string, unknown]> = [
        ['meals.get', { id: mealId }],
        ['meals.deck', { id: mealId }],
      ];
      for (const [path, input] of queries) {
        const res = await trpcQuery(rig.app, path, input, { cookie: userB.cookie });
        expect.soft([403, 404], `${path} as non-member B`).toContain(res.statusCode);
        expect.soft(res.body, `${path} must not leak meal title`).not.toContain('測試約飯');
      }

      const mutations: Array<[string, unknown]> = [
        ['meals.swipe', { id: mealId, placeId, liked: true }],
        ['meals.update', { id: mealId, title: '被改了' }],
        ['meals.cancel', { id: mealId }],
        ['meals.redeal', { id: mealId }],
        ['meals.approveJoin', { id: mealId, ref: 'nonexistentref00', approve: true }],
        ['meals.decideNow', { id: mealId }],
        ['meals.createInviteLink', { id: mealId }],
        ['meals.leave', { id: mealId }],
        ['meals.setEta', { id: mealId, minutes: 5 }],
        ['meals.claimArrival', { id: mealId }],
      ];
      for (const [path, input] of mutations) {
        const res = await trpcMutate(rig.app, path, input, { cookie: userB.cookie });
        expect.soft([403, 404], `${path} as non-member B`).toContain(res.statusCode);
      }
    });

    it('blocks meal guest of meal M from accessing meal N', async () => {
      const rig = makeSecurityRig();
      const host = createUser(rig);
      const mealM = insertTestMeal(rig, host.userId);
      const mealN = insertTestMeal(rig, host.userId);
      const guestM = createGuestForMeal(rig, mealM.mealId, mealM.conversationId);

      const getRes = await trpcQuery(
        rig.app,
        'meals.get',
        { id: mealN.mealId },
        { cookie: guestM.cookie },
      );
      expect([403, 404]).toContain(getRes.statusCode);

      const deckRes = await trpcQuery(
        rig.app,
        'meals.deck',
        { id: mealN.mealId },
        { cookie: guestM.cookie },
      );
      expect([403, 404]).toContain(deckRes.statusCode);

      const chatRes = await trpcQuery(
        rig.app,
        'conversations.messages',
        { conversationId: mealN.conversationId },
        { cookie: guestM.cookie },
      );
      expect([403, 404]).toContain(chatRes.statusCode);
    });

    it('blocks non-member B from reading or mutating A–C DM conversation', async () => {
      const rig = makeSecurityRig();
      const userA = createUser(rig);
      const userB = createUser(rig);
      const userC = createUser(rig);
      const now = rig.clock.now();
      const { low, high } = pairKey(userA.userId, userC.userId);
      insertRow(rig.h.sqlite, 'friendships', {
        user_low: low,
        user_high: high,
        source: 'request',
        created_at: now,
      });
      const convId = nextSecId();
      const msgId = nextSecId();
      insertRow(rig.h.sqlite, 'conversations', {
        id: convId,
        kind: 'dm',
        meal_id: null,
        dm_key: dmKey(userA.userId, userC.userId),
        last_message_at: now,
        created_at: now,
      });
      for (const uid of [userA.userId, userC.userId]) {
        insertRow(rig.h.sqlite, 'conversation_members', {
          conversation_id: convId,
          member_key: `u:${uid}`,
          last_read_message_id: null,
          muted: 0,
          joined_at: now,
          left_at: null,
          created_at: now,
        });
      }
      insertRow(rig.h.sqlite, 'messages', {
        id: msgId,
        conversation_id: convId,
        sender_key: `u:${userA.userId}`,
        kind: 'text',
        body: '秘密訊息內容',
        client_id: null,
        created_at: now,
      });

      const msgRes = await trpcQuery(
        rig.app,
        'conversations.messages',
        { conversationId: convId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(msgRes.statusCode);
      expect(msgRes.body).not.toContain('秘密訊息內容');

      const sendRes = await trpcMutate(
        rig.app,
        'conversations.send',
        { conversationId: convId, body: '偷傳', clientId: nextSecId() },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(sendRes.statusCode);

      const readRes = await trpcMutate(
        rig.app,
        'conversations.markRead',
        { conversationId: convId, messageId: msgId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(readRes.statusCode);

      const muteRes = await trpcMutate(
        rig.app,
        'conversations.mute',
        { conversationId: convId, on: true },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(muteRes.statusCode);
    });

    it('notifications.markRead and pushUnsubscribe by B do not modify A rows', async () => {
      const rig = makeSecurityRig();
      const userA = createUser(rig);
      const userB = createUser(rig);
      const now = rig.clock.now();
      const notifId = nextSecId();
      const subId = nextSecId();
      const endpoint = 'https://push.example.test/sub-a';

      insertRow(rig.h.sqlite, 'notifications', {
        id: notifId,
        user_id: userA.userId,
        kind: 'friend_request',
        ref_type: 'user',
        ref_id: userB.userId,
        title: '好友邀請',
        body: '測試通知',
        read_at: null,
        created_at: now,
      });
      insertRow(rig.h.sqlite, 'push_subscriptions', {
        id: subId,
        user_id: userA.userId,
        endpoint,
        p256dh: 'p256dh-key-a',
        auth: 'auth-key-a',
        last_ok_at: now,
        created_at: now,
      });

      const markRes = await trpcMutate(
        rig.app,
        'notifications.markRead',
        { ids: [notifId] },
        { cookie: userB.cookie },
      );
      expect(markRes.statusCode).toBeLessThan(500);
      const notifRow = rig.h.sqlite
        .prepare('SELECT read_at FROM notifications WHERE id = ?')
        .get(notifId) as { read_at: number | null };
      expect(notifRow.read_at).toBeNull();

      const unsubRes = await trpcMutate(
        rig.app,
        'notifications.pushUnsubscribe',
        { endpoint },
        { cookie: userB.cookie },
      );
      expect(unsubRes.statusCode).toBeLessThan(500);
      const subRow = rig.h.sqlite
        .prepare('SELECT id FROM push_subscriptions WHERE id = ?')
        .get(subId);
      expect(subRow).toBeDefined();
    });

    it('blocks B from removing A photo, reverting A place edit, or removing A place', async () => {
      const rig = makeSecurityRig();
      const userA = createUser(rig);
      const userB = createUser(rig);
      const now = rig.clock.now();
      const placeId = insertTestPlace(rig, { createdBy: userA.userId });
      const photoId = nextSecId();
      const photoPath = `${photoId}.webp`;
      await rig.media.put(photoPath, await makeTinyWebp());
      insertRow(rig.h.sqlite, 'place_photos', {
        id: photoId,
        place_id: placeId,
        user_id: userA.userId,
        source: 'user',
        path: photoPath,
        width: 16,
        height: 16,
        bytes: 64,
        status: 'visible',
        created_at: now,
      });

      const editId = nextSecId();
      insertRow(rig.h.sqlite, 'place_edits', {
        id: editId,
        place_id: placeId,
        user_id: userA.userId,
        field: 'name',
        old_value: JSON.stringify('舊名字'),
        new_value: JSON.stringify('新名字'),
        held: 0,
        created_at: now,
        reverted_at: null,
        reverted_by: null,
      });

      const rmPhoto = await trpcMutate(
        rig.app,
        'places.removePhoto',
        { photoId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(rmPhoto.statusCode);

      const revert = await trpcMutate(
        rig.app,
        'places.revertEdit',
        { editId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(revert.statusCode);

      const rmPlace = await trpcMutate(
        rig.app,
        'places.remove',
        { id: placeId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(rmPlace.statusCode);
    });

    it('hides precise share from non-target B and blocks me.card for non-friend B', async () => {
      const rig = makeSecurityRig();
      const userA = createUser(rig);
      const userB = createUser(rig);
      const userC = createUser(rig);
      const now = rig.clock.now();

      // A shares precise location only with C (not B).
      const shareId = nextSecId();
      insertRow(rig.h.sqlite, 'precise_shares', {
        id: shareId,
        user_id: userA.userId,
        meal_id: null,
        started_at: now,
        ends_at: now + 60 * 60_000,
        stopped_at: null,
        created_at: now,
      });
      insertRow(rig.h.sqlite, 'precise_share_targets', {
        share_id: shareId,
        friend_id: userC.userId,
        created_at: now,
      });

      const activeRes = await trpcQuery(rig.app, 'precise.active', undefined, {
        cookie: userB.cookie,
      });
      expect(activeRes.statusCode).toBe(200);
      expect(activeRes.body).not.toContain(userA.userId);

      const cardRes = await trpcQuery(
        rig.app,
        'me.card',
        { userId: userA.userId },
        { cookie: userB.cookie },
      );
      expect([403, 404]).toContain(cardRes.statusCode);
    });
  });
});
