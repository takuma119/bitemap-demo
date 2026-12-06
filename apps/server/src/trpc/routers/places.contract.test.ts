import { createFakeClock, xpToNext } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = 1_800_000_000_000;
const PLACE_ID = '01901234-5678-7abc-8def-0123456789ab';

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function makeDb(): DbHandle {
  const h = createTestDb();
  seedBase(h);
  handles.push(h);
  return h;
}

function callerFor(h: DbHandle, userId: string | null) {
  const clock = createFakeClock(NOW);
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

describe('places contract', () => {
  it('answers the WP2.5 search procedures on real data', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));

    const search = await caller.places.search({ q: '拉麵' });
    expect(search).toMatchObject({ query: '拉麵', places: [], locations: [] });
    expect(search.cuisines.find((cuisine) => cuisine.label === '拉麵')?.count).toBe(0);
    await expect(caller.places.addRecentSearch({ q: ' 拉麵 ' })).resolves.toEqual({ ok: true });
    await expect(caller.places.recentSearches()).resolves.toEqual(['拉麵']);
    await expect(caller.places.clearRecentSearch({ q: '拉麵' })).resolves.toEqual({ ok: true });
    await expect(caller.places.recentSearches()).resolves.toEqual([]);
  });

  it('keeps the public browse calls public and the user calls signed-in only', async () => {
    const caller = callerFor(makeDb(), null);
    const id = PLACE_ID;

    await expect(caller.places.nearby({ lat: 24.95, lng: 121.24 })).resolves.toMatchObject({
      items: [],
      nextCursor: null,
    });
    await expect(caller.places.get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(caller.places.picks({ lat: 24.95, lng: 121.24 })).resolves.toMatchObject({
      items: [],
    });

    for (const call of [
      caller.places.favorite({ id, on: true }),
      caller.places.report({ id, kind: 'other' }),
      caller.places.recentSearches(),
      caller.places.addRecentSearch({ q: '拉麵' }),
      caller.places.clearRecentSearch({}),
    ]) {
      await expect(call).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    }
  });

  it('accepts forMap filters', async () => {
    const caller = callerFor(makeDb(), null);
    await expect(
      caller.places.forMap({ filters: { openNow: true, cuisines: ['ramen'] } }),
    ).resolves.toMatchObject({ inTown: false });
  });
});

/** A procedure group addressed by name, so a test can pass deliberately bad input. */
type LooseGroup = Record<string, (input: unknown) => Promise<unknown>>;

function loose(group: unknown): LooseGroup {
  return group as LooseGroup;
}

describe('contribution, dice and demo contract (WP2.2/2.6/2.7/2.8)', () => {
  const VALID_CREATE = { name: '測試小吃', category: 'ramen', lat: 24.95, lng: 121.24 };

  it('exposes every new procedure', () => {
    const caller = callerFor(makeDb(), null);
    const places = loose(caller.places);
    const demo = loose(caller.demo);

    for (const name of [
      'create',
      'edit',
      'confirmHours',
      'history',
      'revertEdit',
      'remove',
      'vote',
      'comments',
      'dice',
    ]) {
      expect(typeof places[name], `places.${name}`).toBe('function');
    }
    for (const name of ['get', 'setLocation', 'setClockSpeed']) {
      expect(typeof demo[name], `demo.${name}`).toBe('function');
    }
  });

  it('rejects bad input with BAD_REQUEST before any stub body runs', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    const places = loose(caller.places);
    const demo = loose(caller.demo);

    const cases: ReadonlyArray<readonly [string, LooseGroup, unknown]> = [
      ['create', places, {}],
      ['create', places, { ...VALID_CREATE, name: '  ' }],
      ['create', places, { ...VALID_CREATE, priceMin: 300, priceMax: 200 }],
      ['create', places, { ...VALID_CREATE, hours: [{ weekday: 1, openMin: 600, closeMin: 600 }] }],
      ['edit', places, { id: PLACE_ID, changes: {} }],
      ['edit', places, { id: PLACE_ID, changes: { lat: 24.95 } }],
      ['confirmHours', places, {}],
      ['history', places, { id: 'not-a-uuid' }],
      ['revertEdit', places, {}],
      ['remove', places, { id: 'nope' }],
      ['vote', places, { id: PLACE_ID, tagKey: 'nope', on: true }],
      ['comments', places, { id: PLACE_ID, limit: 51 }],
      ['dice', places, { lat: 24.95 }],
      ['setLocation', demo, { on: true }],
      ['setLocation', demo, { on: true, spotId: 's1', lat: 24.95, lng: 121.24 }],
      ['setClockSpeed', demo, { x: 2 }],
    ];

    for (const [name, group, input] of cases) {
      await expect(group[name]!(input), name).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
  });

  it('keeps the writes signed-in only and the reads public', async () => {
    const h = makeDb();
    const places = loose(callerFor(h, null).places);
    const demo = loose(callerFor(h, null).demo);

    const guarded: ReadonlyArray<readonly [string, LooseGroup, unknown]> = [
      ['create', places, VALID_CREATE],
      ['edit', places, { id: PLACE_ID, changes: { name: '改名' } }],
      ['confirmHours', places, { id: PLACE_ID }],
      ['revertEdit', places, { editId: PLACE_ID }],
      ['remove', places, { id: PLACE_ID }],
      ['vote', places, { id: PLACE_ID, tagKey: 'solo_ok', on: true }],
      ['get', demo, undefined],
      ['setLocation', demo, { on: false }],
      ['setClockSpeed', demo, { x: 1 }],
    ];
    for (const [name, group, input] of guarded) {
      await expect(group[name]!(input), name).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    }

    // WP2.7 implements comments as a public read: an anonymous call reaches
    // the place lookup and gets its not-found answer.
    await expect(places.comments!({ id: PLACE_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // WP2.2 implements history as a public read: an anonymous call reaches the
    // domain and gets its not-found answer, not UNAUTHORIZED.
    await expect(places.history!({ id: PLACE_ID })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // §17 dice is a public read and is implemented from WP2.6 on.
    await expect(places.dice!({ lat: 24.95, lng: 121.24 })).resolves.toMatchObject({
      widened: false,
    });
  });
});

describe('me.get level progress', () => {
  it('reports level 12, 820 XP into it and 1050 to the next', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    let levelStartXp = 0;
    for (let level = 1; level <= 11; level += 1) levelStartXp += xpToNext(level);
    const totalXp = levelStartXp + 820;
    h.sqlite.prepare('UPDATE profiles SET total_xp = ? WHERE user_id = ?').run(totalXp, userId);

    const me = await callerFor(h, userId).me.get();

    expect(me).toMatchObject({ totalXp, level: 12, xpIntoLevel: 820, xpToNext: 1_050 });
  });
});
