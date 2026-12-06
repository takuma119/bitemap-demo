import { DAY_MS, fixedClock, taipeiDay, type Clock } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import {
  createTownWithSpot,
  createUserWithProfile,
  insertRow,
  validRow,
} from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedParity } from '../../seed/parity';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = Date.parse('2026-12-07T12:00:00+08:00');

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function makeDb(): DbHandle {
  const h = createTestDb();
  handles.push(h);
  return h;
}

function callerFor(h: DbHandle, userId: string | null, clock: Clock = fixedClock(NOW)) {
  const ctx: Context = {
    userId,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new EventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
  };
  return appRouter.createCaller(ctx);
}

function createSchool(h: DbHandle, name = '中原大學'): string {
  const schoolId = `school-${Math.random().toString(36).slice(2)}`;
  insertRow(h.sqlite, 'schools', {
    ...validRow('schools', { schoolId }),
    id: schoolId,
    name,
    email_domain: `${schoolId}.edu.tw`,
  });
  return schoolId;
}

function setProfile(h: DbHandle, userId: string, values: Record<string, unknown>): void {
  const entries = Object.entries(values);
  const set = entries.map(([column]) => `"${column}" = ?`).join(', ');
  h.sqlite
    .prepare(`UPDATE profiles SET ${set} WHERE user_id = ?`)
    .run(...entries.map(([, value]) => value as string | number | null), userId);
}

interface CountsFixture {
  a: string;
  b: string;
  c: string;
  townId: string;
  spotId: string;
  mealDone: string;
  mealDecided: string;
  mealMissed: string;
}

function buildCountsFixture(h: DbHandle): CountsFixture {
  const { townId, spotId } = createTownWithSpot(h.sqlite);
  const otherTown = createTownWithSpot(h.sqlite);
  const schoolId = createSchool(h);

  const a = createUserWithProfile(h.sqlite, { id: `a-${NOW}`, phone_e164: '+886912345678' });
  const b = createUserWithProfile(h.sqlite, { id: `b-${NOW}`, phone_e164: '+886900222333' });
  const c = createUserWithProfile(h.sqlite, { id: `c-${NOW}`, phone_e164: null, is_mock: 1 });
  setProfile(h, a, {
    display_name: '阿甲',
    handle: 'user_a',
    town_id: townId,
    school_id: schoolId,
    school_verified_at: NOW,
    gender: 'female',
    line_id: 'line_abc',
    title_key: 'regular',
    bites_balance: 500,
    demo_location_on: 1,
    demo_lat: 24.956,
    demo_lng: 121.24,
    phone_searchable: 1,
    mock_visible: 1,
  });

  const friendPairs = [
    [a, b],
    [a, c],
  ] as const;
  for (const [left, right] of friendPairs) {
    const [low, high] = [left, right].sort();
    insertRow(h.sqlite, 'friendships', {
      ...validRow('friendships', { userId: left, otherUserId: right }),
      user_low: low ?? '',
      user_high: high ?? '',
    });
  }

  const place = (name: string, town: string | null, status: 'active' | 'closed'): string => {
    const placeId = `place-${name}-${NOW}`;
    insertRow(h.sqlite, 'places', {
      ...validRow('places', { placeId }),
      id: placeId,
      town_id: town,
      name,
      status,
      is_mock: 1,
    });
    return placeId;
  };
  const p1 = place('店一', townId, 'active');
  const p2 = place('店二', townId, 'active');
  const p3 = place('店三', otherTown.townId, 'active');
  const p4 = place('店四', townId, 'closed');

  const visit = (placeId: string, day: string, status: 'counted' | 'voided'): void => {
    insertRow(h.sqlite, 'visits', {
      ...validRow('visits', { placeId, userId: a }),
      user_id: a,
      place_id: placeId,
      visit_day: day,
      status,
      counted_at: status === 'counted' ? NOW : null,
      arrived_at: NOW,
      is_mock: 0,
    });
  };
  visit(p1, '2026-11-01', 'counted');
  visit(p2, '2026-11-02', 'counted');
  visit(p1, '2026-11-03', 'counted');
  visit(p3, '2026-11-04', 'counted');
  visit(p4, '2026-11-05', 'voided');

  let mealIndex = 0;
  const meal = (
    host: string,
    state: 'done' | 'decided',
    arrived: ReadonlyArray<readonly [string, boolean]>,
  ): string => {
    mealIndex += 1;
    const mealId = `meal-${mealIndex}-${NOW}`;
    insertRow(h.sqlite, 'meals', {
      ...validRow('meals', { mealId, userId: host }),
      id: mealId,
      host_user_id: host,
      state,
      done_at: state === 'done' ? NOW : null,
      is_mock: 1,
    });
    for (const [member, isArrived] of arrived) {
      insertRow(h.sqlite, 'meal_members', {
        ...validRow('meal_members', { mealId, userId: member }),
        meal_id: mealId,
        member_key: `u:${member}`,
        user_id: member,
        role: member === host ? 'host' : 'member',
        status: 'joined',
        arrived_at: isArrived ? NOW : null,
      });
    }
    return mealId;
  };
  const mealDone = meal(b, 'done', [
    [a, true],
    [b, true],
  ]);
  const mealDecided = meal(b, 'decided', [
    [a, true],
    [b, true],
  ]);
  const mealMissed = meal(b, 'done', [
    [a, true],
    [c, false],
  ]);

  insertRow(h.sqlite, 'identities', {
    ...validRow('identities', { userId: a }),
    user_id: a,
    provider: 'line',
  });

  const today = taipeiDay(NOW);
  const yesterday = taipeiDay(NOW - DAY_MS);
  const ledgerRow = (day: string, delta: number): void => {
    insertRow(h.sqlite, 'ledger', {
      ...validRow('ledger', { userId: a }),
      user_id: a,
      day,
      delta,
      currency: 'bites',
      reason: 'stamp',
      ref_id: `ref-${Math.random().toString(36).slice(2)}`,
    });
  };
  ledgerRow(today, 30);
  ledgerRow(today, -10);
  ledgerRow(yesterday, 50);

  const item = (itemId: string, price: number, unlockKind: string | null): void => {
    insertRow(h.sqlite, 'items', {
      ...validRow('items', { itemId }),
      id: itemId,
      price_bites: price,
      unlock_kind: unlockKind,
      unlock_param: unlockKind === null ? null : 1,
    });
  };
  item('hat:affordable', 100, null);
  item('hat:expensive', 1_000, null);
  item('hat:owned', 100, null);
  item('hat:unlock', 100, 'level');
  insertRow(h.sqlite, 'user_items', {
    ...validRow('user_items', { userId: a, itemId: 'hat:owned' }),
    user_id: a,
    item_id: 'hat:owned',
  });

  insertRow(h.sqlite, 'notifications', validRow('notifications', { userId: a }));
  insertRow(h.sqlite, 'notifications', validRow('notifications', { userId: a }));
  insertRow(h.sqlite, 'notifications', {
    ...validRow('notifications', { userId: a }),
    read_at: NOW,
  });

  return { a, b, c, townId, spotId, mealDone, mealDecided, mealMissed };
}

describe('me.get', () => {
  it('returns the profile, account and count fields the me screens need', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    const caller = callerFor(h, fixture.a);

    const me = await caller.me.get();

    expect(me.displayName).toBe('阿甲');
    expect(me.handle).toBe('user_a');
    expect(me.title).toBe('巷口常客');
    expect(me.school).toEqual({ name: '中原大學', verified: true });
    expect(me.gender).toBe('female');
    expect(me.lineId).toBe('line_abc');
    expect(me.phoneMasked).toBe('+886 912 *** 678');
    expect(me.phoneSearchable).toBe(true);
    expect(me.mockVisible).toBe(true);
    expect(me.linkedProviders).toEqual(['line']);
    expect(me.demo).toEqual({ on: true, spotName: '校門口', clockSpeed: 1 });
    expect(me.bitesBalance).toBe(500);
    expect(me.bitesToday).toBe(30);
    expect(me.counts).toEqual({
      friends: 2,
      ateWith: 1,
      passportStamped: 2,
      passportTotal: 2,
      wardrobeUnlockable: 1,
    });
    expect(me.unread).toEqual({ notifications: 2 });
  });

  it('stops counting mock friends when 示範資料 is off', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    const caller = callerFor(h, fixture.a);

    await caller.me.setMockVisible({ on: false });
    const me = await caller.me.get();

    expect(me.mockVisible).toBe(false);
    expect(me.counts.friends).toBe(1);
    expect(me.counts.ateWith).toBe(1);
  });

  it('returns up to two friend faces ordered by display name, personas only while 示範資料 is on', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    setProfile(h, fixture.b, {
      display_name: '小美',
      species: 'taro',
      colour: 'orig',
      hat: null,
      acc: null,
    });
    setProfile(h, fixture.c, {
      display_name: '阿哲',
      species: 'corn',
      colour: 'orig',
      hat: 'ramen',
      acc: null,
    });
    const caller = callerFor(h, fixture.a);

    let me = await caller.me.get();
    expect(me.friendFaces).toEqual([
      { species: 'taro', colour: 'orig', hat: null, acc: null },
      { species: 'corn', colour: 'orig', hat: 'ramen', acc: null },
    ]);

    await caller.me.setMockVisible({ on: false });
    me = await caller.me.get();
    expect(me.friendFaces).toEqual([{ species: 'taro', colour: 'orig', hat: null, acc: null }]);
  });

  it('reports no demo spot when the position is off or far from a spot', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    setProfile(h, fixture.a, { demo_location_on: 0 });
    const caller = callerFor(h, fixture.a);
    expect((await caller.me.get()).demo.spotName).toBeNull();

    setProfile(h, fixture.a, { demo_location_on: 1, demo_lat: 25.1, demo_lng: 121.6 });
    expect((await caller.me.get()).demo.spotName).toBeNull();
  });
});

describe('me.update', () => {
  it('rejects a taken handle in another case with CONFLICT', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    setProfile(h, fixture.b, { handle: 'taken_name' });
    const caller = callerFor(h, fixture.a);

    await expect(caller.me.update({ handle: 'TAKEN_NAME' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: '這個 ID 已經有人用了',
    });
  });

  it('rejects a reserved handle at the schema boundary', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    const caller = callerFor(h, fixture.a);

    await expect(caller.me.update({ handle: 'admin' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(caller.me.update({ handle: 'deleted123' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('stores a new handle lowercased and reflects gender, LINE ID and phone search', async () => {
    const h = makeDb();
    const fixture = buildCountsFixture(h);
    const caller = callerFor(h, fixture.a);

    await caller.me.update({
      displayName: '新名字',
      handle: 'New_Handle',
      gender: 'other',
      lineId: 'My.Line_1',
      phoneSearchable: false,
    });
    let me = await caller.me.get();
    expect(me.handle).toBe('new_handle');
    expect(me.displayName).toBe('新名字');
    expect(me.gender).toBe('other');
    expect(me.lineId).toBe('my.line_1');
    expect(me.phoneSearchable).toBe(false);

    await caller.me.update({ gender: null, lineId: null });
    me = await caller.me.get();
    expect(me.gender).toBeNull();
    expect(me.lineId).toBeNull();
  });
});

describe('me.get on the parity seed', () => {
  it('returns the v5 me-screen values the model can produce', async () => {
    const h = makeDb();
    seedParity(h);
    const row = h.sqlite
      .prepare('SELECT id FROM users WHERE phone_e164 = ?')
      .get('+886900000001') as {
      id: string;
    };
    const caller = callerFor(h, row.id);

    const me = await caller.me.get();

    expect(me.displayName).toBe('小晴');
    expect(me.handle).toBe('xiaoqing');
    expect(me.titleKey).toBe('regular');
    expect(me.title).toBe('巷口常客');
    expect(me.level).toBe(12);
    expect(me.xpIntoLevel).toBe(820);
    expect(me.xpToNext).toBe(1_050);
    expect(me.bitesBalance).toBe(1_250);
    expect(me.bitesToday).toBe(40);
    expect(me.school).toEqual({ name: '中原大學', verified: true });
    expect(me.visibility).toBe('anon');
    expect(me.linkedProviders).toEqual([]);
    expect(me.phoneMasked).toBe('+886 900 *** 001');
    expect(me.mockVisible).toBe(true);
    expect(me.demo).toEqual({ on: false, spotName: null, clockSpeed: 1 });
    expect(me.counts.friends).toBe(3);
    expect(me.counts.ateWith).toBe(3);
    // Computed from the parity DB, not a literal: priced items I do not own
    // that my balance can afford.
    const unlockable = h.sqlite
      .prepare(
        `SELECT COUNT(*) AS c FROM items i
          WHERE i.unlock_kind IS NULL
            AND i.price_bites IS NOT NULL
            AND i.price_bites <= ?
            AND NOT EXISTS (
              SELECT 1 FROM user_items ui WHERE ui.user_id = ? AND ui.item_id = i.id
            )`,
      )
      .get(me.bitesBalance, row.id) as { c: number };
    expect(me.counts.wardrobeUnlockable).toBe(unlockable.c);
    // v5 prints 21/140, which the seven-place parity town cannot produce.
    expect(me.counts.passportStamped).toBe(0);
    expect(me.counts.passportTotal).toBe(7);
    expect(me.unread.notifications).toBe(0);
  });
});
