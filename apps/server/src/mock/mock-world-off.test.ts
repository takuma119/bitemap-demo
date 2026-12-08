/**
 * WP6.2 acceptance tests (test-first) for the global `MOCK_WORLD=off` sweep
 * (`rules.md` §20.4).
 *
 * With `mockWorld: false` on a DB that still contains all seeded personas,
 * a real user A whose personal 示範資料 toggle is ON (`mock_visible = 1`)
 * must see zero persona rows anywhere, while still seeing real user B,
 * A–B interactions, and mock places.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { all, num, one } from '../db/test-fixtures';
import {
  GATE,
  NOW,
  bootDriver,
  capturePresence,
  deleteJobs,
  enterFix,
  errorCode,
  makeDriverApp,
  query,
  queryRaw,
  signIn,
  snapshot,
  type DriverRig,
} from './driver/driver-rig.fixture';
import { buildWipeWorld, type WipeWorld } from './wipe.fixture';

/**
 * Recursively scans a JSON-like value and fails if any string equals or
 * contains a persona id, `u:<personaId>`, or persona display name.
 */
function assertNoPersonaLeak(
  value: unknown,
  personaIds: ReadonlySet<string>,
  personaNames: ReadonlySet<string>,
  label: string,
  path = '$',
): void {
  if (typeof value === 'string') {
    const bare = value.startsWith('u:') ? value.slice(2) : value;
    expect(personaIds.has(bare), `${label} leaked persona id at ${path}: ${value}`).toBe(false);
    expect(personaNames.has(value), `${label} leaked persona name at ${path}: ${value}`).toBe(
      false,
    );
    for (const id of personaIds) {
      if (value.includes(id)) {
        expect.fail(`${label} leaked persona id ${id} inside string at ${path}: ${value}`);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoPersonaLeak(value[i], personaIds, personaNames, label, `${path}[${i}]`);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoPersonaLeak(v, personaIds, personaNames, label, `${path}.${k}`);
    }
  }
}

describe('WP6.2 MOCK_WORLD=off global sweep (§20.4)', () => {
  let world: WipeWorld;
  let offRig: DriverRig;
  let cookieA: string;
  let personaGhostId: string;

  beforeAll(async () => {
    world = await buildWipeWorld();

    // Ensure user A has personal 示範資料 = ON.
    world.h.sqlite
      .prepare('UPDATE profiles SET mock_visible = 1 WHERE user_id = ?')
      .run(world.userA.userId);

    // Grab a live persona ghost id from a mockWorld: true build first.
    await bootDriver(world.rig);
    await enterFix(world.rig, world.userA.cookie, GATE);
    const snapOn = await snapshot(world.rig, world.userA.cookie, GATE);
    expect(snapOn.ghosts.length).toBeGreaterThan(0);
    personaGhostId = snapOn.ghosts[0]!.ghostId;

    // Build a second app on the SAME DB with mockWorld: false.
    offRig = makeDriverApp(world.h, NOW, { mockWorld: false, mockDriver: 'manual' });
    cookieA = await signIn(offRig, world.userA.userId);
    await enterFix(offRig, cookieA, GATE);
  }, 120_000);

  afterAll(async () => {
    await offRig.app.close();
    await world.rig.app.close();
  });

  it('hides every persona across social, meals, presence, rank, places, me and notifications', async () => {
    const { personaIds, personaNames } = world;

    const friendsList = await query<{ items: Array<{ userId: string }> }>(
      offRig,
      cookieA,
      'friends.list',
    );
    assertNoPersonaLeak(friendsList, personaIds, personaNames, 'friends.list');

    const friendsOverview = await query<unknown>(offRig, cookieA, 'friends.overview');
    assertNoPersonaLeak(friendsOverview, personaIds, personaNames, 'friends.overview');

    const inbox = await query<unknown>(offRig, cookieA, 'requests.inbox');
    assertNoPersonaLeak(inbox, personaIds, personaNames, 'requests.inbox');

    const convList = await query<{ items: Array<{ id: string }> }>(
      offRig,
      cookieA,
      'conversations.list',
      {},
    );
    assertNoPersonaLeak(convList, personaIds, personaNames, 'conversations.list');

    const badge = await query<unknown>(offRig, cookieA, 'conversations.badge');
    assertNoPersonaLeak(badge, personaIds, personaNames, 'conversations.badge');

    const mealsMine = await query<{ items: Array<{ id: string }> }>(
      offRig,
      cookieA,
      'meals.listMine',
      {},
    );
    assertNoPersonaLeak(mealsMine, personaIds, personaNames, 'meals.listMine');

    const mealInvites = await query<unknown>(offRig, cookieA, 'meals.invitesForMe', {});
    assertNoPersonaLeak(mealInvites, personaIds, personaNames, 'meals.invitesForMe');

    const joinable = await query<unknown>(offRig, cookieA, 'meals.joinable', {
      lat: GATE.lat,
      lng: GATE.lng,
    });
    assertNoPersonaLeak(joinable, personaIds, personaNames, 'meals.joinable');

    const snapOff = await snapshot(offRig, cookieA, GATE);
    expect(snapOff.ghosts).toHaveLength(0);
    assertNoPersonaLeak(snapOff, personaIds, personaNames, 'presence.snapshot');

    // people.ghost with a persona ghost id from mockWorld=on must return NOT_FOUND.
    const ghostRes = await queryRaw(offRig, cookieA, 'people.ghost', { ghostId: personaGhostId });
    expect(ghostRes.statusCode).not.toBe(200);
    expect(errorCode(ghostRes)).toBe('NOT_FOUND');

    const rankFriends = await query<unknown>(offRig, cookieA, 'rank.friends');
    assertNoPersonaLeak(rankFriends, personaIds, personaNames, 'rank.friends');

    const placeComments = await query<unknown>(offRig, cookieA, 'places.comments', {
      id: world.mockPlaceId,
    });
    assertNoPersonaLeak(placeComments, personaIds, personaNames, 'places.comments');

    const placeDetail = await query<unknown>(offRig, cookieA, 'places.get', {
      id: world.mockPlaceId,
      lat: GATE.lat,
      lng: GATE.lng,
    });
    assertNoPersonaLeak(placeDetail, personaIds, personaNames, 'places.get');

    const placePhotos = await query<unknown>(offRig, cookieA, 'places.photos', {
      id: world.mockPlaceId,
    });
    assertNoPersonaLeak(placePhotos, personaIds, personaNames, 'places.photos');

    const meGet = await query<unknown>(offRig, cookieA, 'me.get');
    assertNoPersonaLeak(meGet, personaIds, personaNames, 'me.get');

    // notifications.list must not 500 (200 or NOT_IMPLEMENTED only).
    const notifRes = await queryRaw(offRig, cookieA, 'notifications.list', {});
    if (notifRes.statusCode === 200) {
      assertNoPersonaLeak(
        notifRes.json<{ result: { data: unknown } }>().result.data,
        personaIds,
        personaNames,
        'notifications.list',
      );
    } else {
      expect(errorCode(notifRes)).toBe('NOT_IMPLEMENTED');
    }
  }, 60_000);

  it('still shows real user B, A–B DM, real meal, and mock places', async () => {
    const friendsList = await query<{ items: Array<{ userId: string }> }>(
      offRig,
      cookieA,
      'friends.list',
    );
    expect(friendsList.items.map((f) => f.userId)).toContain(world.userB.userId);

    const convList = await query<{ items: Array<{ id: string }> }>(
      offRig,
      cookieA,
      'conversations.list',
      {},
    );
    expect(convList.items.map((c) => c.id)).toContain(world.dmConversationId);

    const mealsMine = await query<{ items: Array<{ id: string }> }>(
      offRig,
      cookieA,
      'meals.listMine',
      {},
    );
    expect(mealsMine.items.map((m) => m.id)).toContain(world.realMealId);

    const nearby = await query<{ items: Array<{ id: string }> }>(offRig, cookieA, 'places.nearby', {
      lat: GATE.lat,
      lng: GATE.lng,
    });
    const mockPlaceIds = new Set(
      all(world.h.sqlite, `SELECT id FROM places WHERE is_mock = 1`).map((r) => String(r['id'])),
    );
    expect(nearby.items.some((p) => mockPlaceIds.has(p.id))).toBe(true);
  }, 60_000);

  it('keeps the driver inert and schedules no mock.* jobs on boot', async () => {
    deleteJobs(world.h);
    const intentsBefore = all(world.h.sqlite, `SELECT * FROM intents ORDER BY id`);

    offRig.app.mockDriver!.start();
    expect(offRig.app.mockDriver!.running).toBe(false);

    const cap = capturePresence(offRig.clock);
    try {
      for (let i = 0; i < 60; i += 1) {
        offRig.clock.advance(1_000);
        await offRig.app.mockDriver!.tick();
      }
      expect(cap.fixes).toHaveLength(0);
    } finally {
      cap.restore();
    }
    expect(all(world.h.sqlite, `SELECT * FROM intents ORDER BY id`)).toEqual(intentsBefore);

    // Booting with mockDriver: 'auto' and mockWorld: false must not schedule mock.* jobs.
    const autoOffRig = makeDriverApp(world.h, NOW, { mockWorld: false, mockDriver: 'auto' });
    try {
      await autoOffRig.app.ready();
      const mockJobs = num(
        one(world.h.sqlite, `SELECT COUNT(*) AS c FROM jobs WHERE kind LIKE 'mock.%'`)['c'],
      );
      expect(mockJobs).toBe(0);
    } finally {
      await autoOffRig.app.close();
    }
  }, 60_000);
});
