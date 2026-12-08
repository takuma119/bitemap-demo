import {
  DAY_MS,
  DWELL_MS,
  HOUR_MS,
  PHOTO_REPORT_HIDE_COUNT,
  createFakeClock,
  notificationHref,
  taipeiDay,
  taipeiTimeAt,
} from '@bitemap/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow, validRow } from '../db/test-fixtures';
import {
  conversationMembers,
  friendships,
  meals,
  notifications,
  profiles,
  pushSubscriptions,
} from '../db/schema';
import { createRuntimeIds } from '../ids';
import { reconcileMealJobs } from '../meals/jobs';
import { FakePushTransport } from './fake-push';
import { drainPushes, formatTaipeiHHMM } from './notify';
import { ghostIdFor } from '../privacy/alias';
import { seedBase } from '../seed/base';
import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { mutateRaw, readData, setIntent, signIn } from '../social/social-rig.fixture';
import { pairKey } from '../social/relations';

const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const KEYS = deriveAppKeys(DEV_APP_SECRET);
const GATE = { lat: 24.957228, lng: 121.240428 };

interface TriggerRig {
  app: ReturnType<typeof buildApp>;
  h: DbHandle;
  clock: ReturnType<typeof createFakeClock>;
  logs: string[];
  push: FakePushTransport;
  townId: string;
}

const openRigs: TriggerRig[] = [];

afterEach(async () => {
  for (const rig of openRigs.splice(0)) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
});

async function makeRig(): Promise<TriggerRig> {
  const h = createTestDb();
  const clock = createFakeClock(NOW);
  seedBase(h);
  const townRow = h.sqlite.prepare(`SELECT id FROM towns LIMIT 1`).get() as { id: string };
  const townId = townRow.id;
  const push = new FakePushTransport();
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    jobs: 'manual',
    mockDriver: 'off',
    visitTicker: 'manual',
    push,
    logger: false,
  });
  await app.ready();
  const rig: TriggerRig = { app, h, clock, logs: [], push, townId };
  openRigs.push(rig);
  return rig;
}

function addUser(rig: TriggerRig, displayName: string): string {
  const id = createRuntimeIds(rig.clock).next();
  createUserWithProfile(rig.h.sqlite, { id, created_at: rig.clock.now() });
  rig.h.db
    .update(profiles)
    .set({ displayName, visibility: 'anon' })
    .where(eq(profiles.userId, id))
    .run();
  return id;
}

function addFriend(rig: TriggerRig, a: string, b: string, ageMs = 2 * DAY_MS): void {
  const { low, high } = pairKey(a, b);
  rig.h.db
    .insert(friendships)
    .values({
      userLow: low,
      userHigh: high,
      source: 'request',
      createdAt: rig.clock.now() - ageMs,
    })
    .onConflictDoNothing()
    .run();
}

function addPlace(rig: TriggerRig, name: string, createdBy: string | null = null): string {
  const id = createRuntimeIds(rig.clock).next();
  const now = rig.clock.now();
  insertRow(rig.h.sqlite, 'places', {
    ...validRow('places'),
    id,
    town_id: rig.townId,
    name,
    lat: GATE.lat,
    lng: GATE.lng,
    source: createdBy ? 'user' : 'mock',
    created_by: createdBy,
    status: 'active',
    created_at: now,
    updated_at: now,
  });
  return id;
}

function addSub(rig: TriggerRig, userId: string, label: string): void {
  rig.h.db
    .insert(pushSubscriptions)
    .values({
      id: createRuntimeIds(rig.clock).next(),
      userId,
      endpoint: `https://push.example/${label}`,
      p256dh: 'p256dh',
      auth: 'auth',
      lastOkAt: null,
      createdAt: rig.clock.now(),
    })
    .run();
}

function rowsFor(rig: TriggerRig, userId: string) {
  return rig.h.db.select().from(notifications).where(eq(notifications.userId, userId)).all();
}

function call(rig: TriggerRig, path: string, cookie: string, input?: unknown) {
  return mutateRaw(rig, cookie, path, input);
}

describe('§19 notification triggers', () => {
  it('meal.invite, meal.joinRequest, meal.approved, meal.decided, and meal.soon', async () => {
    const rig = await makeRig();
    const hostName = '主揪小王';
    const friendName = '好友阿明';
    const strangerName = '路人小華';
    const placeName = '拉麵測試屋';

    const host = addUser(rig, hostName);
    const friend = addUser(rig, friendName);
    const stranger = addUser(rig, strangerName);
    addFriend(rig, host, friend);
    addPlace(rig, placeName);

    const hostCookie = await signIn(rig, host);
    const strangerCookie = await signIn(rig, stranger);

    const meetAt = NOW + 2 * HOUR_MS;
    const spotLabel = '校門口';
    const created = readData<{ id: string }>(
      await call(rig, 'meals.create', hostCookie, {
        mode: 'swipe',
        meetAt,
        meet: { lat: GATE.lat, lng: GATE.lng, label: spotLabel },
        foodKeys: [],
        budgetMax: null,
        capacity: 4,
        openToNearby: true,
        approvalRequired: true,
        womenOnly: false,
        sameSchoolOnly: false,
        inviteUserIds: [friend],
      }),
    );

    // 1. Meal invite
    const inviteRows = rowsFor(rig, friend);
    expect(inviteRows).toHaveLength(1);
    expect(inviteRows[0]?.kind).toBe('meal.invite');
    expect(inviteRows[0]?.body).toBe(`${hostName} 邀你 ${formatTaipeiHHMM(meetAt)} 吃飯`);
    expect(notificationHref('meal.invite', inviteRows[0]!.refType, inviteRows[0]!.refId)).toBe(
      '/meals-home',
    );
    expect(rowsFor(rig, host)).toHaveLength(0);

    // 2. Join request
    await call(rig, 'meals.ackTableRules', strangerCookie, {});
    await call(rig, 'meals.requestJoin', strangerCookie, { id: created.id });
    const hostRows = rowsFor(rig, host);
    expect(hostRows).toHaveLength(1);
    expect(hostRows[0]?.kind).toBe('meal.joinRequest');
    expect(hostRows[0]?.body).toBe('有人想加入你的開放飯局');
    expect(rowsFor(rig, stranger)).toHaveLength(0);

    // 3. Request approved
    const reqRow = rig.h.sqlite
      .prepare(
        `SELECT member_key AS mk FROM meal_members WHERE meal_id = ? AND status = 'requested'`,
      )
      .get(created.id) as { mk: string };
    const { mealRefOf } = await import('../meals/refs');
    const ref = mealRefOf(KEYS.mealRef, created.id, reqRow.mk);
    await call(rig, 'meals.approveJoin', hostCookie, {
      id: created.id,
      ref,
      approve: true,
    });
    const approvedRows = rowsFor(rig, stranger);
    expect(approvedRows).toHaveLength(1);
    expect(approvedRows[0]?.kind).toBe('meal.approved');
    expect(approvedRows[0]?.body).toBe(`你加入了 ${formatTaipeiHHMM(meetAt)} 的飯局`);

    // 4. Decision
    await call(rig, 'meals.decideNow', hostCookie, { id: created.id });
    const hostDecided = rowsFor(rig, host).find((r) => r.kind === 'meal.decided');
    const strangerDecided = rowsFor(rig, stranger).find((r) => r.kind === 'meal.decided');
    const expectedDecidedBody = `就吃 ${placeName}！${formatTaipeiHHMM(meetAt)} ${spotLabel}集合`;
    expect(hostDecided?.body).toBe(expectedDecidedBody);
    expect(strangerDecided?.body).toBe(expectedDecidedBody);

    // 5. 30 min before meeting (meal.soon): fires once, deduped on restart
    rig.clock.set(meetAt - 30 * 60 * 1000);
    await rig.app.jobs.runDue();
    const soonBody = `${formatTaipeiHHMM(meetAt)} 要集合囉 · ${spotLabel}`;
    expect(
      rowsFor(rig, host)
        .filter((r) => r.kind === 'meal.soon')
        .map((r) => r.body),
    ).toEqual([soonBody]);
    expect(
      rowsFor(rig, stranger)
        .filter((r) => r.kind === 'meal.soon')
        .map((r) => r.body),
    ).toEqual([soonBody]);

    // Restart / reconcile does not fire again
    reconcileMealJobs(rig.h, rig.app.jobs, rig.clock.now());
    await rig.app.jobs.runDue();
    expect(rowsFor(rig, host).filter((r) => r.kind === 'meal.soon')).toHaveLength(1);
  });

  it('meal.soon does not fire if meal is cancelled or meet_at moved', async () => {
    const rig = await makeRig();
    const host = addUser(rig, '主揪');
    addPlace(rig, '便當店');
    const hostCookie = await signIn(rig, host);

    const meetAt = NOW + 2 * HOUR_MS;
    const m1 = readData<{ id: string }>(
      await call(rig, 'meals.create', hostCookie, {
        mode: 'swipe',
        meetAt,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        foodKeys: [],
        budgetMax: null,
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
        capacity: 4,
      }),
    );
    await call(rig, 'meals.decideNow', hostCookie, { id: m1.id });
    rig.h.db.update(meals).set({ state: 'cancelled' }).where(eq(meals.id, m1.id)).run();

    const m2 = readData<{ id: string }>(
      await call(rig, 'meals.create', hostCookie, {
        mode: 'swipe',
        meetAt,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        foodKeys: [],
        budgetMax: null,
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
        capacity: 4,
      }),
    );
    await call(rig, 'meals.decideNow', hostCookie, { id: m2.id });
    rig.h.db
      .update(meals)
      .set({ meetAt: meetAt + HOUR_MS })
      .where(eq(meals.id, m2.id))
      .run();

    rig.clock.set(meetAt - 30 * 60 * 1000);
    await rig.app.jobs.runDue();
    expect(rowsFor(rig, host).filter((r) => r.kind === 'meal.soon')).toHaveLength(0);
  });

  it('request.message, message.dm (push-only, respects mute), friend.request/accepted, precise.started', async () => {
    const rig = await makeRig();
    const aliceName = '愛麗絲';
    const bobName = '鮑伯';
    const alice = addUser(rig, aliceName);
    const bob = addUser(rig, bobName);
    addSub(rig, alice, 'alice');
    addSub(rig, bob, 'bob');

    const aliceCookie = await signIn(rig, alice);
    const bobCookie = await signIn(rig, bob);

    // 6. Message request: exact copy, no sender alias or text
    setIntent(rig.h, bob, { untilAt: NOW + HOUR_MS });
    rig.clock.set(NOW - 11 * 60 * 1000);
    await call(rig, 'presence.update', bobCookie, {
      lat: GATE.lat,
      lng: GATE.lng,
      accuracy: 10,
      at: rig.clock.now(),
    });
    rig.clock.set(NOW);
    await call(rig, 'presence.update', aliceCookie, {
      lat: GATE.lat,
      lng: GATE.lng,
      accuracy: 10,
      at: rig.clock.now(),
    });
    const bobGhostId = ghostIdFor(bob, taipeiDay(NOW), KEYS.ghost);
    readData(
      await call(rig, 'requests.send', aliceCookie, {
        ghostId: bobGhostId,
        body: '秘密訊息內容',
      }),
    );
    const reqNotif = rowsFor(rig, bob).find((r) => r.kind === 'request.message');
    expect(reqNotif?.body).toBe('有人傳訊息給你');
    expect(JSON.stringify(reqNotif)).not.toContain('秘密訊息內容');
    expect(JSON.stringify(reqNotif)).not.toContain(aliceName);
    expect(rowsFor(rig, alice)).toHaveLength(0);

    // 9. Friend request + accepted
    await call(rig, 'friends.request', aliceCookie, { userId: bob });
    const frNotif = rowsFor(rig, bob).find((r) => r.kind === 'friend.request');
    expect(frNotif?.body).toBe(`${aliceName} 想加你好友`);

    const frRow = rig.h.sqlite
      .prepare(`SELECT id FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?`)
      .get(alice, bob) as { id: string };
    await call(rig, 'friends.respond', bobCookie, {
      requestId: frRow.id,
      accept: true,
    });
    const faNotif = rowsFor(rig, alice).find((r) => r.kind === 'friend.accepted');
    expect(faNotif?.body).toBe(`${bobName} 接受了`);

    // 7. DM message: push-only, respects mute
    const dm = readData<{ conversationId: string }>(
      await call(rig, 'conversations.openDm', aliceCookie, { userId: bob }),
    );
    rig.push.sent = [];
    const longMsg = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十超長尾巴';
    readData(
      await call(rig, 'conversations.send', aliceCookie, {
        conversationId: dm.conversationId,
        body: longMsg,
        clientId: createRuntimeIds(rig.clock).next(),
      }),
    );
    await drainPushes();
    expect(rowsFor(rig, bob).filter((r) => r.kind === 'message.dm')).toHaveLength(0);
    expect(rig.push.sent).toHaveLength(1);
    expect(rig.push.sent[0]?.payload.body).toBe(
      `${aliceName}：${[...longMsg].slice(0, 30).join('')}`,
    );
    expect(rig.push.sent[0]?.payload.tag).toBe(`conv:${dm.conversationId}`);

    // Muted member gets no push
    rig.h.db
      .update(conversationMembers)
      .set({ muted: true })
      .where(
        and(
          eq(conversationMembers.conversationId, dm.conversationId),
          eq(conversationMembers.memberKey, `u:${bob}`),
        ),
      )
      .run();
    rig.push.sent = [];
    readData(
      await call(rig, 'conversations.send', aliceCookie, {
        conversationId: dm.conversationId,
        body: '靜音後訊息',
        clientId: createRuntimeIds(rig.clock).next(),
      }),
    );
    await drainPushes();
    expect(rig.push.sent).toHaveLength(0);

    // 10. Precise share started (friendship must be >= 24h old)
    rig.clock.advance(2 * DAY_MS);
    const aliceCookie2 = await signIn(rig, alice);
    readData(
      await call(rig, 'precise.start', aliceCookie2, {
        friendIds: [bob],
        duration: '15m',
        consent: true,
      }),
    );
    const preciseNotif = rowsFor(rig, bob).find((r) => r.kind === 'precise.started');
    expect(preciseNotif?.body).toBe(`${aliceName} 開始跟你分享位置（15 分鐘）`);
  });

  it('stamp.counted (when requested), place.firstVisitor, and content.hidden (photo auto-hide)', async () => {
    const rig = await makeRig();
    const creator = addUser(rig, '建店人');
    const visitor = addUser(rig, '來訪者');
    const placeName = '私房豆花';
    const placeId = addPlace(rig, placeName, creator);

    const visitorCookie = await signIn(rig, visitor);

    // Enter place and dwell until counted, with 乾了叫我
    rig.app.visits.onFix(
      visitor,
      { lat: GATE.lat, lng: GATE.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    rig.clock.advance(35_000);
    rig.app.visits.onFix(
      visitor,
      { lat: GATE.lat, lng: GATE.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    const dwelling = rig.h.sqlite
      .prepare(`SELECT id FROM visits WHERE user_id = ? AND status = 'dwelling'`)
      .get(visitor) as { id: string };
    await call(rig, 'stamps.notifyWhenCounted', visitorCookie, { visitId: dwelling.id });

    rig.clock.advance(DWELL_MS + 1000);
    rig.app.visits.onFix(
      visitor,
      { lat: GATE.lat, lng: GATE.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );

    const stampNotif = rowsFor(rig, visitor).find((r) => r.kind === 'stamp.counted');
    expect(stampNotif).toBeDefined();
    expect(stampNotif?.body).toMatch(new RegExp(`^印章乾了！${placeName} \\+\\d+ Bites$`));

    const firstVisNotif = rowsFor(rig, creator).find((r) => r.kind === 'place.firstVisitor');
    expect(firstVisNotif?.body).toBe(`有人去了你新增的${placeName}！+20 Bites`);

    // 12. Content hidden (photo auto-hide after PHOTO_REPORT_HIDE_COUNT reports)
    const photoId = createRuntimeIds(rig.clock).next();
    insertRow(rig.h.sqlite, 'place_photos', {
      ...validRow('place_photos'),
      id: photoId,
      place_id: placeId,
      user_id: creator,
      status: 'visible',
      created_at: rig.clock.now(),
    });

    for (let i = 0; i < PHOTO_REPORT_HIDE_COUNT; i += 1) {
      const reporter = addUser(rig, `檢舉人${i}`);
      const rCookie = await signIn(rig, reporter);
      readData(
        await call(rig, 'safety.reports.create', rCookie, {
          targetKind: 'photo',
          targetId: photoId,
          reason: 'inappropriate',
        }),
      );
    }

    const hiddenNotif = rowsFor(rig, creator).find((r) => r.kind === 'content.hidden');
    expect(hiddenNotif?.body).toBe('你新增的內容被檢舉隱藏，等待審核');
    expect(hiddenNotif?.refId).toBe(placeId);
  });
});
