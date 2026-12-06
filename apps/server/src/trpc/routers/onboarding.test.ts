import { createFakeClock } from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { seedMock } from '../../seed/mock';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = 1_800_000_000_000;
const CYCLE_GATE = { lat: 24.9572279, lng: 121.2404276 };
const TAIPEI_101 = { lat: 25.0339, lng: 121.5645 };

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function makeDb(withMock = false): DbHandle {
  const h = createTestDb();
  seedBase(h);
  if (withMock) seedMock(h, { now: NOW });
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

function scalar<T>(h: DbHandle, sql: string, ...params: unknown[]): T {
  return h.sqlite.prepare(sql).get(...params) as T;
}

describe('towns.nearest', () => {
  let caller: ReturnType<typeof callerFor>;

  beforeAll(() => {
    caller = callerFor(makeDb(), null);
  });

  it('finds CYCU at the school gate and reports it in town', async () => {
    const result = await caller.towns.nearest(CYCLE_GATE);

    expect(result).not.toBeNull();
    expect(result?.town.slug).toBe('cycu');
    expect(result?.town.name).toBe('中原大學');
    expect(result?.inTown).toBe(true);
    expect(result?.distanceM).toBeLessThan(500);
  });

  it('still reports the nearest town far away, outside its radius', async () => {
    const result = await caller.towns.nearest(TAIPEI_101);

    expect(result?.town.slug).toBe('cycu');
    expect(result?.inTown).toBe(false);
    expect(result?.distanceM).toBeGreaterThan(25_000);
  });

  it('returns null when no town exists', async () => {
    const h = createTestDb();
    handles.push(h);
    const empty = callerFor(h, null);
    await expect(empty.towns.nearest(CYCLE_GATE)).resolves.toBeNull();
  });

  it('rejects out-of-range coordinates', async () => {
    await expect(caller.towns.nearest({ lat: 91, lng: 0 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(caller.towns.nearest({ lat: 0, lng: 181 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});

describe('towns.get', () => {
  it('returns the town with its zones and sorted spots', async () => {
    const h = makeDb();
    const caller = callerFor(h, null);
    const townId = scalar<{ id: string }>(h, 'SELECT id FROM towns WHERE slug = ?', 'cycu').id;

    const result = await caller.towns.get({ id: townId });

    expect(result.town.slug).toBe('cycu');
    expect(result.zones).toHaveLength(2);
    expect(result.spots).toHaveLength(5);
    expect(result.spots.map((spot) => spot.name)[0]).toBe('校門口');
    expect(result.spots.map((spot) => spot.sort)).toEqual([0, 1, 2, 3, 4]);
  });

  it('rejects an unknown town with NOT_FOUND', async () => {
    const caller = callerFor(makeDb(), null);
    await expect(caller.towns.get({ id: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('me.setCreature', () => {
  it('updates the creature, grants both items and is idempotent', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    const result = await caller.me.setCreature({
      displayName: '小晴',
      species: 'pudding',
      colour: 'matcha',
    });

    expect(result).toMatchObject({ displayName: '小晴', species: 'pudding', colour: 'matcha' });
    const profile = scalar<{ species: string; colour: string; display_name: string }>(
      h,
      'SELECT species, colour, display_name FROM profiles WHERE user_id = ?',
      userId,
    );
    expect(profile).toEqual({ species: 'pudding', colour: 'matcha', display_name: '小晴' });

    const items = h.sqlite
      .prepare('SELECT item_id FROM user_items WHERE user_id = ? ORDER BY item_id')
      .all(userId) as Array<{ item_id: string }>;
    expect(items.map((row) => row.item_id)).toEqual(['colour:matcha', 'species:pudding']);

    await caller.me.setCreature({ species: 'pudding', colour: 'matcha' });
    const again = h.sqlite
      .prepare('SELECT COUNT(*) AS c FROM user_items WHERE user_id = ?')
      .get(userId) as { c: number };
    expect(again.c).toBe(2);
  });

  it('rejects a displayName longer than 10 characters', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    await expect(
      caller.me.setCreature({
        displayName: '一二三四五六七八九十十一',
        species: 'pig',
        colour: 'orig',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('requires a session', async () => {
    const caller = callerFor(makeDb(), null);
    await expect(caller.me.setCreature({ species: 'pig', colour: 'orig' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('me.setTaste', () => {
  it('saves three tags with positions 0..2 and the budget band', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    const result = await caller.me.setTaste({
      tags: ['ramen', 'dessert', 'late_night'],
      budgetBand: '200_400',
    });

    expect(result).toEqual({ tags: ['ramen', 'dessert', 'late_night'], budgetBand: '200_400' });
    const rows = h.sqlite
      .prepare(
        'SELECT tag_key, position FROM profile_taste_tags WHERE user_id = ? ORDER BY position',
      )
      .all(userId) as Array<{ tag_key: string; position: number }>;
    expect(rows).toEqual([
      { tag_key: 'ramen', position: 0 },
      { tag_key: 'dessert', position: 1 },
      { tag_key: 'late_night', position: 2 },
    ]);
    const profile = scalar<{ budget_band: string }>(
      h,
      'SELECT budget_band FROM profiles WHERE user_id = ?',
      userId,
    );
    expect(profile.budget_band).toBe('200_400');
  });

  it('accepts skipping taste with no tags and clears earlier picks', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);
    await caller.me.setTaste({ tags: ['ramen'], budgetBand: 'lt100' });

    await expect(caller.me.setTaste({ tags: [], budgetBand: 'any' })).resolves.toEqual({
      tags: [],
      budgetBand: 'any',
    });
    const rows = h.sqlite
      .prepare('SELECT COUNT(*) AS c FROM profile_taste_tags WHERE user_id = ?')
      .get(userId) as { c: number };
    expect(rows.c).toBe(0);
  });

  it('dedupes repeated tags', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    const result = await caller.me.setTaste({
      tags: ['ramen', 'ramen', 'curry'],
      budgetBand: '100_200',
    });
    expect(result.tags).toEqual(['ramen', 'curry']);
  });

  it('rejects four tags', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    await expect(
      caller.me.setTaste({
        tags: ['ramen', 'noodles', 'dessert', 'coffee'],
        budgetBand: 'any',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('me.setVisibility', () => {
  it('updates the visibility mode and rejects an invalid mode', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    await expect(caller.me.setVisibility({ mode: 'hidden' })).resolves.toEqual({
      mode: 'hidden',
    });
    const profile = scalar<{ visibility: string }>(
      h,
      'SELECT visibility FROM profiles WHERE user_id = ?',
      userId,
    );
    expect(profile.visibility).toBe('hidden');

    await expect(
      // @ts-expect-error an invalid mode never reaches the handler
      caller.me.setVisibility({ mode: 'public' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('me.joinTown', () => {
  it('joins an existing town', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);
    const townId = scalar<{ id: string }>(h, 'SELECT id FROM towns WHERE slug = ?', 'cycu').id;

    const result = await caller.me.joinTown({ townId });

    expect(result.town).toMatchObject({
      id: townId,
      slug: 'cycu',
      name: '中原大學',
      short: '中原',
    });
    const profile = scalar<{ town_id: string | null }>(
      h,
      'SELECT town_id FROM profiles WHERE user_id = ?',
      userId,
    );
    expect(profile.town_id).toBe(townId);
  });

  it('rejects an unknown town with NOT_FOUND', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);
    await expect(caller.me.joinTown({ townId: 'missing' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('me.get', () => {
  it('returns the profile, town and taste tags in position order', async () => {
    const h = makeDb();
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);
    const townId = scalar<{ id: string }>(h, 'SELECT id FROM towns WHERE slug = ?', 'cycu').id;

    await caller.me.setCreature({ displayName: '小晴', species: 'taro', colour: 'boba' });
    await caller.me.setTaste({ tags: ['curry', 'coffee'], budgetBand: 'lt100' });
    await caller.me.setVisibility({ mode: 'count' });
    await caller.me.joinTown({ townId });

    const me = await caller.me.get();

    expect(me).toMatchObject({
      userId,
      displayName: '小晴',
      species: 'taro',
      colour: 'boba',
      budgetBand: 'lt100',
      visibility: 'count',
      townId,
      tasteTags: ['curry', 'coffee'],
      onboardingDone: false,
      totalXp: 0,
      bitesBalance: 0,
      titleKey: 'newbie',
    });
    expect(me.town).toMatchObject({ id: townId, slug: 'cycu', name: '中原大學' });
    expect(me.handle).toMatch(/^h_/);
  });
});

describe('me.completeOnboarding', () => {
  it('sets onboardingDoneAt once and creates the starter pack once with mock data', async () => {
    const h = makeDb(true);
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    const first = await caller.me.completeOnboarding();
    expect(first).toEqual({ onboardingDone: true, starterPackCreated: true });

    const done = scalar<{ onboarding_done_at: number | null; starter_pack_at: number | null }>(
      h,
      'SELECT onboarding_done_at, starter_pack_at FROM profiles WHERE user_id = ?',
      userId,
    );
    expect(done.onboarding_done_at).toBe(NOW);
    expect(done.starter_pack_at).toBe(NOW);

    const mealCount = scalar<{ c: number }>(
      h,
      `SELECT COUNT(*) AS c FROM meal_members WHERE user_id = ?`,
      userId,
    ).c;

    const second = await caller.me.completeOnboarding();
    expect(second).toEqual({ onboardingDone: true, starterPackCreated: false });
    const after = scalar<{ c: number }>(
      h,
      `SELECT COUNT(*) AS c FROM meal_members WHERE user_id = ?`,
      userId,
    );
    expect(after.c).toBe(mealCount);
  });

  it('works in a base-only DB without a starter pack', async () => {
    const h = makeDb(false);
    const userId = createUserWithProfile(h.sqlite);
    const caller = callerFor(h, userId);

    await expect(caller.me.completeOnboarding()).resolves.toEqual({
      onboardingDone: true,
      starterPackCreated: false,
    });
    const me = await caller.me.get();
    expect(me.onboardingDone).toBe(true);
  });
});
