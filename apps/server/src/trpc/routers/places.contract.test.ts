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

describe('places contract stubs', () => {
  it('answers every stub with NOT_IMPLEMENTED for a signed-in user', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    const id = PLACE_ID;

    await expect(caller.places.nearby({ lat: 24.95, lng: 121.24 })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.get({ id })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    await expect(caller.places.picks({ lat: 24.95, lng: 121.24 })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.favorite({ id, on: true })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.report({ id, kind: 'other' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.search({ q: '拉麵' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.recentSearches()).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.addRecentSearch({ q: '拉麵' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.clearRecentSearch({})).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
  });

  it('keeps the public stubs public and the user stubs signed-in only', async () => {
    const caller = callerFor(makeDb(), null);
    const id = PLACE_ID;

    await expect(caller.places.nearby({ lat: 24.95, lng: 121.24 })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.get({ id })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    await expect(caller.places.picks({ lat: 24.95, lng: 121.24 })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    });
    await expect(caller.places.search({ q: '拉麵' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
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

  it('describes forMap filters without applying them yet', async () => {
    const caller = callerFor(makeDb(), null);
    await expect(
      caller.places.forMap({ filters: { openNow: true, cuisines: ['ramen'] } }),
    ).resolves.toMatchObject({ inTown: false });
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
