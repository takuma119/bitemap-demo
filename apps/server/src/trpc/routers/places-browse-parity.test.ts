/**
 * WP2.4 parity values on `seedParity`, frozen at 2026-12-07 12:08 Taipei with
 * 小晴 at her seeded position. Differences from v5 that the rules force are
 * asserted explicitly so the UI worker can rely on them.
 */
import { createFakeClock } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { PARITY_NOW_MS, PARITY_POSITIONS, seedParity } from '../../seed/parity';
import type { Context } from '../context';
import { appRouter } from '../root';

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function parityCaller() {
  const h = createTestDb();
  seedParity(h);
  handles.push(h);
  const me = h.sqlite.prepare("SELECT user_id FROM profiles WHERE handle = 'xiaoqing'").get() as {
    user_id: string;
  };
  const clock = createFakeClock(PARITY_NOW_MS);
  const ctx: Context = {
    userId: me.user_id,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new EventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
  };
  return { h, caller: appRouter.createCaller(ctx) };
}

describe('WP2.4 parity data', () => {
  it('returns v5 list values for the six map-half places', async () => {
    const { caller } = parityCaller();
    const { items } = await caller.places.nearby({
      lat: PARITY_POSITIONS.me.lat,
      lng: PARITY_POSITIONS.me.lng,
      radiusM: 1500,
      limit: 50,
    });
    const byName = new Map(items.map((item) => [item.name, item]));

    const ramen = byName.get('拉麵職人');
    expect(ramen).toMatchObject({
      open: true,
      closesAt: '21:00',
      walkMin: 4,
      priceMin: 150,
      priceMax: 250,
      rating: 4.5,
      ratingCount: 812,
      revisit: { rate: 0.86, visitors: 52 },
    });
    // v5 shows 3 joined members on the 12:30 ramen meal; the seeded meal has 5.
    expect(ramen?.social).toBe('阿哲 上週來過 · 5 人想約飯 12:30');

    const bento = byName.get('阿嬤便當');
    expect(bento).toMatchObject({
      open: true,
      closesAt: '19:30',
      walkMin: 6,
      priceMin: 90,
      priceMax: 140,
      rating: 4.4,
      ratingCount: 530,
      revisit: { rate: 0.91, visitors: 38 },
    });
    expect(bento?.social).toBe('附近 2 人想約飯');

    const beef = byName.get('實踐路牛肉麵');
    expect(beef).toMatchObject({
      open: true,
      closesAt: '20:30',
      walkMin: 8,
      revisit: { rate: 0.78, visitors: 64 },
    });
    expect(beef?.social).toBeNull();

    const egg = byName.get('早安蛋餅屋');
    expect(egg).toMatchObject({ open: true, closesAt: '13:30', walkMin: 3 });
    expect(egg?.social).toBeNull();

    const curry = byName.get('巷口咖哩');
    expect(curry).toMatchObject({ open: true, closesAt: '20:00', walkMin: 5 });
    expect(curry?.social).toBeNull();

    const douhua = byName.get('夜市豆花');
    expect(douhua).toMatchObject({
      open: true,
      closesAt: '24:00',
      walkMin: 7,
      revisit: { rate: 0.88, visitors: 41 },
    });
    expect(douhua?.social).toBeNull();
  });

  it('returns the v5 place-card detail for 拉麵職人', async () => {
    const { caller } = parityCaller();
    const nearby = await caller.places.nearby({
      lat: PARITY_POSITIONS.me.lat,
      lng: PARITY_POSITIONS.me.lng,
      radiusM: 1500,
      limit: 50,
    });
    const ramen = nearby.items.find((item) => item.name === '拉麵職人');
    expect(ramen).toBeDefined();
    const detail = await caller.places.get({
      id: ramen?.id ?? '',
      lat: PARITY_POSITIONS.me.lat,
      lng: PARITY_POSITIONS.me.lng,
    });

    expect(detail).toMatchObject({
      name: '拉麵職人',
      open: true,
      closesAt: '21:00',
      rating: 4.5,
      ratingCount: 812,
      friendsVisited: 2,
      latestFriendStamp: { name: '阿哲', minutesAgo: 12 },
      favourite: false,
      source: 'mock',
      address: '實踐路 21 號',
      photos: [],
      createdByName: null,
    });
    // v5 prints 「3 天前確認」; the seeded place row keeps hours_checked_at at the
    // parity instant, which the seed rule forbids changing, so the API says 0.
    expect(detail.hoursCheckedDaysAgo).toBe(0);
  });

  it('returns picks for the formula, which differ from v5 cards', async () => {
    const { caller } = parityCaller();
    const picks = await caller.places.picks({
      lat: PARITY_POSITIONS.me.lat,
      lng: PARITY_POSITIONS.me.lng,
    });
    expect(picks.slot).toBe('lunch');
    expect(picks.slotZh).toBe('午餐');
    expect(picks.header).toBe('依再訪率');
    expect(picks.items.map((item) => item.place.name)).toEqual([
      '夜市豆花',
      '拉麵職人',
      '阿嬤便當',
      '早安蛋餅屋',
    ]);
    const hints = new Map(picks.items.map((item) => [item.place.name, item.hint]));
    expect(hints.get('拉麵職人')).toBe('12:30');
    expect(hints.get('夜市豆花')).toBe('今晚');
    expect(hints.get('阿嬤便當')).toBe('今天');
    expect(hints.get('早安蛋餅屋')).toBe('今天');
  });
});
