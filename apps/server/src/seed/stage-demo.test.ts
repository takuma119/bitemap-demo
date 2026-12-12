/**
 * Stage-demo scenario acceptance tests (B1+B2): 小晴's pristine starting
 * state, the `午餐四人組` deck and starting tally, the featured ghost and
 * the 1-tap reset. Expected values come from the brief and the shared
 * level math, never from the seed's own constants.
 */
import {
  DAY_MS,
  STAMP_XP,
  STRANGER_DELAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  haversineM,
  levelForXp,
  mulberry32,
  taipeiDay,
  taipeiDayStart,
  taipeiWeekday,
  xpToNext,
  type FakeClock,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { places } from '../db/schema';
import { STAGE_DEMO_DWELL_MS, dwellMsForUser } from '../demo/dwell';
import {
  STAGE_DEMO_EGG_GHOST_POINT,
  buildItinerary,
  positionIn,
  stageDemoGhostPosition,
  walkWindow,
} from '../mock/driver/movement';
import { createMockDriver } from '../mock/driver';
import { PresenceStore } from '../presence/store';
import { buildSnapshot, loadViewer } from '../privacy/assemble';
import { viewFor, type EngineSubject } from '../privacy/engine';
import { FakeRoutingProvider } from '../routing/fake';
import { deriveAppKeys } from '../secrets';
import { loadPlaceExtras, summarisePlace, type PlaceRow } from '../places/browse';
import { stageDemoOpenState } from '../places/stage-demo';
import { EventHub } from '../realtime/hub';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { resetStageDemoScenario, seedStageDemo } from './stage-demo';

/** 02:00 Taipei — the late-night rehearsal instant. */
const NOW = Date.parse('2026-12-08T02:00:00+08:00');
const GATE = { lat: 24.957228, lng: 121.240428 };

let h: DbHandle;

beforeAll(() => {
  h = createTestDb();
  seedStageDemo(h, NOW);
}, 180_000);

afterAll(() => {
  if (h.sqlite.open) h.close();
});

function rows<T>(sql: string, ...params: unknown[]): T[] {
  return h.sqlite.prepare(sql).all(...params) as T[];
}

function row<T>(sql: string, ...params: unknown[]): T | undefined {
  return h.sqlite.prepare(sql).get(...params) as T | undefined;
}

function scalar<T>(sql: string, ...params: unknown[]): T {
  const found = row<Record<string, T>>(sql, ...params);
  const key = found === undefined ? '' : (Object.keys(found)[0] ?? '');
  return found?.[key] as T;
}

interface XiaoQing {
  user_id: string;
  species: string;
  colour: string;
  hat: string | null;
  acc: string | null;
  total_xp: number;
  bites_balance: number;
  demo_location_on: number;
  demo_lat: number | null;
  demo_lng: number | null;
  clock_speed: number;
}

function xiaoqing(): XiaoQing {
  const found = row<XiaoQing>(
    `SELECT user_id, species, colour, hat, acc, total_xp, bites_balance,
            demo_location_on, demo_lat, demo_lng, clock_speed
       FROM profiles WHERE handle = 'xiaoqing'`,
  );
  if (found === undefined) throw new Error('stage-demo did not seed 小晴');
  return found;
}

function userIdByHandle(handle: string): string {
  return scalar<string>('SELECT user_id FROM profiles WHERE handle = ?', handle);
}

function placeIdByName(name: string): string {
  return scalar<string>('SELECT id FROM places WHERE name = ?', name);
}

function tallyByPlaceName(mealId: string): Map<string, number> {
  const tally = new Map<string, number>();
  for (const entry of rows<{ name: string; n: number }>(
    `SELECT p.name AS name, COUNT(*) AS n
       FROM meal_swipes s JOIN places p ON p.id = s.place_id
      WHERE s.meal_id = ? AND s.liked = 1
      GROUP BY p.name`,
    mealId,
  )) {
    tally.set(entry.name, entry.n);
  }
  return tally;
}

type Caller = ReturnType<typeof appRouter.createCaller>;

function makeCaller(
  presence: PresenceStore,
  clock: FakeClock,
  demoScenario: boolean,
): (userId: string | null) => Caller {
  return (userId: string | null): Caller => {
    const ctx: Context = {
      userId,
      guest: null,
      ip: '127.0.0.1',
      req: {} as Context['req'],
      res: {} as Context['res'],
      hub: new EventHub({ clock }),
      h,
      presence,
      clock,
      demoScenario,
    };
    return appRouter.createCaller(ctx);
  };
}

describe('stage-demo: 小晴 starting state', () => {
  it('builds on the full 140-place catalog', () => {
    expect(scalar<number>('SELECT COUNT(*) AS n FROM places WHERE is_mock = 1')).toBe(140);
  });

  it('is Lv.12, exactly one counted stamp below Lv.13, at 1,250 Bites', () => {
    const me = xiaoqing();
    const lv13Threshold = Array.from({ length: 12 }, (_, i) => xpToNext(i + 1)).reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(lv13Threshold).toBe(9_300);
    expect(me.total_xp).toBe(lv13Threshold - STAMP_XP);
    expect(me.total_xp).toBe(9_270);
    const progress = levelForXp(me.total_xp);
    expect(progress.level).toBe(12);
    expect(progress.xpIntoLevel + STAMP_XP).toBe(progress.xpToNext);
    expect(me.bites_balance).toBe(1_250);

    // The ledger agrees with the profile caches, with +40 Bites today.
    const sums = new Map<string, number>();
    for (const entry of rows<{ currency: string; total: number }>(
      'SELECT currency, SUM(delta) AS total FROM ledger WHERE user_id = ? GROUP BY currency',
      me.user_id,
    )) {
      sums.set(entry.currency, entry.total);
    }
    expect(sums.get('xp')).toBe(me.total_xp);
    expect(sums.get('bites')).toBe(me.bites_balance);
    expect(
      scalar<number>(
        `SELECT COALESCE(SUM(delta), 0) AS total FROM ledger
          WHERE user_id = ? AND currency = 'bites' AND day = ?`,
        me.user_id,
        taipeiDay(NOW),
      ),
    ).toBe(40);
  });

  it('wears pig/orig with no hat or accessory and owns neither unlock yet', () => {
    const me = xiaoqing();
    expect(me.species).toBe('pig');
    expect(me.colour).toBe('orig');
    expect(me.hat).toBeNull();
    expect(me.acc).toBeNull();
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM user_items
          WHERE user_id = ? AND item_id IN ('hat:ramen', 'acc:lantern')`,
        me.user_id,
      ),
    ).toBe(0);
  });

  it('has 14 distinct counted stamps, 2 of them ramen, and 拉麵職人 never stamped', () => {
    const me = xiaoqing();
    expect(
      scalar<number>(
        `SELECT COUNT(DISTINCT place_id) AS n FROM visits
          WHERE user_id = ? AND status = 'counted'`,
        me.user_id,
      ),
    ).toBe(14);
    const ramenNames = rows<{ name: string }>(
      `SELECT p.name AS name FROM visits v JOIN places p ON p.id = v.place_id
        WHERE v.user_id = ? AND v.status = 'counted' AND p.category = 'ramen'
        ORDER BY p.name`,
      me.user_id,
    ).map((entry) => entry.name);
    expect(ramenNames).toEqual(['醬油拉麵舖', '豚骨拉麵屋'].sort());
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM visits
          WHERE user_id = ? AND place_id = ? AND status = 'counted'`,
        me.user_id,
        placeIdByName('拉麵職人'),
      ),
    ).toBe(0);
    for (const required of ['阿嬤便當', '夜市豆花', '早安蛋餅屋', '珍奶研究所']) {
      expect(
        scalar<number>(
          `SELECT COUNT(*) AS n FROM visits
            WHERE user_id = ? AND place_id = ? AND status = 'counted'`,
          me.user_id,
          placeIdByName(required),
        ),
      ).toBe(1);
    }
  });

  it('starts at 校門口 with the demo location on and 小美 as safety contact', () => {
    const me = xiaoqing();
    expect(me.demo_location_on).toBe(1);
    expect(me.demo_lat).toBeCloseTo(GATE.lat, 9);
    expect(me.demo_lng).toBeCloseTo(GATE.lng, 9);
    expect(
      row<{ name: string; phone: string }>(
        'SELECT name, phone_e164 AS phone FROM safety_contacts WHERE user_id = ?',
        me.user_id,
      ),
    ).toEqual({ name: '小美', phone: '+886912345678' });
  });

  it('has 小美, 阿哲, Mia and 凱文 as friends', () => {
    const me = xiaoqing();
    const friendNames = rows<{ display_name: string }>(
      `SELECT p.display_name AS display_name FROM friendships f
         JOIN profiles p ON p.user_id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
        WHERE f.user_low = ? OR f.user_high = ?
        ORDER BY p.display_name`,
      me.user_id,
      me.user_id,
      me.user_id,
    ).map((entry) => entry.display_name);
    expect(friendNames).toEqual(['Mia', '凱文', '小美', '阿哲'].sort());
  });
});

describe('stage-demo: 午餐四人組 voucher', () => {
  function lunchMeal(): {
    id: string;
    host_user_id: string;
    state: string;
    mode: string;
    capacity: number;
    meet_label: string;
    meet_at: number;
  } {
    const found = row<{
      id: string;
      host_user_id: string;
      state: string;
      mode: string;
      capacity: number;
      meet_label: string;
      meet_at: number;
    }>(
      `SELECT id, host_user_id, state, mode, capacity, meet_label, meet_at
         FROM meals WHERE title = '午餐四人組'`,
    );
    if (found === undefined) throw new Error('stage-demo did not seed 午餐四人組');
    return found;
  }

  it('is a choosing swipe meal hosted by 小晴 at 校門口 with the exact deck', () => {
    const me = xiaoqing();
    const meal = lunchMeal();
    expect(meal.host_user_id).toBe(me.user_id);
    expect(meal.state).toBe('choosing');
    expect(meal.mode).toBe('swipe');
    expect(meal.capacity).toBe(4);
    expect(meal.meet_label).toBe('校門口');
    expect(meal.meet_at).toBeGreaterThan(NOW);
    expect(meal.meet_at % (5 * 60_000)).toBe(0);

    const deck = rows<{ name: string }>(
      `SELECT p.name AS name FROM meal_candidates c JOIN places p ON p.id = c.place_id
        WHERE c.meal_id = ? AND c.deck_round = 1 ORDER BY c.position`,
      meal.id,
    ).map((entry) => entry.name);
    expect(deck).toEqual([
      '拉麵職人',
      '巷口咖哩',
      '阿嬤便當',
      '實踐路牛肉麵',
      '夜市豆花',
      '早安蛋餅屋',
    ]);
    const members = rows<{ display_name: string }>(
      `SELECT p.display_name AS display_name FROM meal_members m
         JOIN profiles p ON p.user_id = m.user_id
        WHERE m.meal_id = ? ORDER BY p.display_name`,
      meal.id,
    ).map((entry) => entry.display_name);
    expect(members).toEqual(['Mia', '小美', '阿哲', '小晴'].sort());
  });

  it('starts at an exact 2–2 tally, and 小晴 voting for both makes 3–3', () => {
    const me = xiaoqing();
    const meal = lunchMeal();
    const before = tallyByPlaceName(meal.id);
    expect(before.get('巷口咖哩')).toBe(2);
    expect(before.get('拉麵職人')).toBe(2);
    expect(before.get('阿嬤便當')).toBe(1);
    expect(before.get('實踐路牛肉麵') ?? 0).toBe(0);

    for (const name of ['拉麵職人', '巷口咖哩']) {
      h.sqlite
        .prepare(
          `INSERT INTO meal_swipes (meal_id, deck_round, member_key, place_id, liked, at, created_at)
           VALUES (?, 1, ?, ?, 1, ?, ?)`,
        )
        .run(meal.id, `u:${me.user_id}`, placeIdByName(name), NOW, NOW);
    }
    const after = tallyByPlaceName(meal.id);
    expect(after.get('巷口咖哩')).toBe(3);
    expect(after.get('拉麵職人')).toBe(3);
    h.sqlite
      .prepare('DELETE FROM meal_swipes WHERE meal_id = ? AND member_key = ?')
      .run(meal.id, `u:${me.user_id}`);
    expect(tallyByPlaceName(meal.id).get('拉麵職人')).toBe(2);
  });

  it('seeds the meal chat lines from 小美 and 阿哲', () => {
    const meal = lunchMeal();
    const lines = rows<{ sender: string; body: string }>(
      `SELECT p.display_name AS sender, m.body AS body
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         JOIN profiles p ON p.user_id = substr(m.sender_key, 3)
        WHERE c.meal_id = ? AND m.kind = 'text'
        ORDER BY m.created_at`,
      meal.id,
    );
    expect(lines).toEqual([
      { sender: '小美', body: '我想吃咖哩' },
      { sender: '阿哲', body: '我先去佔位子' },
    ]);
  });

  it('seeds 想睡的珍奶 pending 夜市豆花 invite and the nearby open tables', () => {
    const me = xiaoqing();
    const invite = row<{ from_name: string; place_name: string; status: string }>(
      `SELECT p.display_name AS from_name, pl.name AS place_name, i.status AS status
         FROM meal_invites i
         JOIN profiles p ON p.user_id = i.from_user_id
         JOIN meals m ON m.id = i.meal_id
         JOIN places pl ON pl.id = m.place_id
        WHERE i.to_user_id = ? AND i.status = 'pending'`,
      me.user_id,
    );
    expect(invite).toEqual({
      from_name: '想睡的珍奶',
      place_name: '夜市豆花',
      status: 'pending',
    });

    const tables = rows<{ host: string; title: string; place_name: string | null }>(
      `SELECT p.display_name AS host, m.title AS title, pl.name AS place_name
         FROM meals m
         JOIN profiles p ON p.user_id = m.host_user_id
         LEFT JOIN places pl ON pl.id = m.place_id
        WHERE m.open_to_nearby = 1 AND m.state = 'choosing' AND m.meet_at > ?
        ORDER BY m.meet_at`,
      NOW,
    );
    expect(tables.length).toBeGreaterThanOrEqual(2);
    expect(
      tables.some((table) => table.host === '剛下課的番茄' && table.place_name === '實踐路牛肉麵'),
    ).toBe(true);
    expect(tables.some((table) => table.title === '中原夜市小吃團')).toBe(true);
    const chickenHost = tables.find((table) => table.title === '中原夜市小吃團');
    expect(chickenHost?.host).toBe('排隊的雞排');
  });
});

describe('stage-demo: hero places', () => {
  it('carries the v5 revisit rates and the curry note', () => {
    const statOf = (name: string): { rate: number; visitors: number } => {
      const found = row<{ rate: number; visitors: number }>(
        `SELECT s.revisit_rate AS rate, s.visitors_180d AS visitors
           FROM place_stats s JOIN places p ON p.id = s.place_id WHERE p.name = ?`,
        name,
      );
      if (found === undefined) throw new Error(`no stats for ${name}`);
      return found;
    };
    expect(statOf('阿嬤便當').rate).toBeCloseTo(0.91, 9);
    expect(statOf('拉麵職人').rate).toBeCloseTo(0.86, 9);
    expect(statOf('巷口咖哩').rate).toBeCloseTo(0.73, 9);
    expect(statOf('阿嬤便當').visitors).toBeGreaterThanOrEqual(10);
    expect(scalar<string>('SELECT why FROM places WHERE name = ?', '巷口咖哩')).toBe(
      '香料味重，加飯免費',
    );
    const ramen = row<{ lat: number; lng: number }>(
      'SELECT lat, lng FROM places WHERE name = ?',
      '拉麵職人',
    );
    expect(ramen).toBeDefined();
    if (ramen !== undefined) {
      const distanceM = haversineM(GATE, ramen);
      expect(distanceM).toBeGreaterThan(50);
      expect(distanceM).toBeLessThan(400);
    }
  });

  it('seeds 阿嬤便當 crowd tags past the display threshold and the 1-liners', () => {
    const bentoId = placeIdByName('阿嬤便當');
    for (const tag of ['solo_ok', 'no_queue', 'student_price']) {
      expect(
        scalar<number>(
          'SELECT COUNT(*) AS n FROM place_tag_votes WHERE place_id = ? AND tag_key = ?',
          bentoId,
          tag,
        ),
      ).toBeGreaterThanOrEqual(3);
    }
    const comments = rows<{ author: string; comment: string }>(
      `SELECT p.display_name AS author, v.comment AS comment
         FROM visits v JOIN profiles p ON p.user_id = v.user_id
        WHERE v.place_id = ? AND v.comment IS NOT NULL
        ORDER BY v.comment_at`,
      bentoId,
    );
    expect(comments).toContainEqual({
      author: '凱文',
      comment: '控肉超軟嫩，學生價吃超飽，不用排隊！',
    });
    expect(comments.some((entry) => entry.author === '小美')).toBe(true);
  });
});

describe('stage-demo: featured ghost and 24/7 rehearsal guard', () => {
  it('pins 害羞的蛋餅 near 校門口 with a ramen intent, even at 02:00', () => {
    const eggId = userIdByHandle('danbing');
    const profile = row<{ species: string }>(
      'SELECT species FROM profiles WHERE user_id = ?',
      eggId,
    );
    expect(profile?.species).toBe('bun');
    const intent = row<{ food_key: string; until_at: number; ended_at: number | null }>(
      `SELECT food_key, until_at, ended_at FROM intents
        WHERE user_id = ? AND ended_at IS NULL`,
      eggId,
    );
    expect(intent?.food_key).toBe('ramen');
    expect(intent?.until_at).toBeGreaterThan(NOW);

    const distanceM = haversineM(GATE, STAGE_DEMO_EGG_GHOST_POINT);
    expect(distanceM).toBeGreaterThan(30);
    expect(distanceM).toBeLessThan(70);
    expect(stageDemoGhostPosition(eggId, eggId, true)).toEqual(STAGE_DEMO_EGG_GHOST_POINT);
    expect(stageDemoGhostPosition(eggId, eggId, false)).toBeNull();
    expect(stageDemoGhostPosition(eggId, 'someone-else', true)).toBeNull();

    // The pinned itinerary covers the whole Taipei day, 02:00 included.
    const dayStart = taipeiDayStart(NOW);
    const window = walkWindow(dayStart, true);
    expect(NOW).toBeGreaterThanOrEqual(window.start);
    expect(NOW).toBeLessThan(window.end);
    const itinerary = buildItinerary({
      persona: { userId: eggId, homeLat: GATE.lat, homeLng: GATE.lng, paceMps: 1 },
      places: [{ id: 'p1', lat: GATE.lat, lng: GATE.lng }],
      vertices: [GATE],
      centre: GATE,
      radiusM: 900,
      seed: 1,
      dayStart,
      pinnedPoint: STAGE_DEMO_EGG_GHOST_POINT,
      demoScenario: true,
    });
    expect(positionIn(itinerary, NOW)).toEqual(STAGE_DEMO_EGG_GHOST_POINT);
  });

  it('re-seeds presence on reset: egg fix aged past the stranger delay', () => {
    const clock = createFakeClock(NOW);
    const presence = new PresenceStore({ clock });
    resetStageDemoScenario(h, presence, NOW);
    const eggId = userIdByHandle('danbing');
    const eggFix = presence.latest(eggId, NOW);
    expect(eggFix).not.toBeNull();
    expect(eggFix?.lat).toBeCloseTo(STAGE_DEMO_EGG_GHOST_POINT.lat, 9);
    expect(eggFix?.lng).toBeCloseTo(STAGE_DEMO_EGG_GHOST_POINT.lng, 9);
    expect(NOW - (eggFix?.at ?? NOW)).toBeGreaterThanOrEqual(STRANGER_DELAY_MS);

    const me = xiaoqing();
    const myFix = presence.latest(me.user_id, NOW);
    expect(myFix?.lat).toBeCloseTo(GATE.lat, 9);
    expect(myFix?.lng).toBeCloseTo(GATE.lng, 9);
  });

  it('reports hero shops open at 02:00 only while the scenario is on', () => {
    const hours = [{ weekday: taipeiWeekday(NOW), openMin: 660, closeMin: 1260 }];
    for (const name of [
      '拉麵職人',
      '阿嬤便當',
      '巷口咖哩',
      '實踐路牛肉麵',
      '夜市豆花',
      '早安蛋餅屋',
    ]) {
      expect(stageDemoOpenState(name, hours, NOW, true)?.open).toBe(true);
      expect(stageDemoOpenState(name, hours, NOW, false)?.open).toBe(false);
    }
    // A non-hero place keeps its real hours either way.
    expect(stageDemoOpenState('珍奶研究所', hours, NOW, true)?.open).toBe(false);
  });

  it('flows the guard through loadPlaceExtras and summarisePlace', () => {
    const previous = process.env.DEMO_SCENARIO;
    process.env.DEMO_SCENARIO = 'on';
    try {
      const ramenId = placeIdByName('拉麵職人');
      const extras = loadPlaceExtras(h, [ramenId]).get(ramenId);
      expect(extras?.hours).toHaveLength(7);
      expect(
        extras?.hours?.every((interval) => interval.openMin === 0 && interval.closeMin === 1440),
      ).toBe(true);
      const ramenRow = h.db
        .select()
        .from(places)
        .where(eq(places.id, ramenId))
        .get() as unknown as PlaceRow & { townId: string | null };
      const summary = summarisePlace(
        { place: ramenRow, extras: extras!, distanceM: 200 },
        NOW,
        null,
      );
      expect(summary.open).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.DEMO_SCENARIO;
      else process.env.DEMO_SCENARIO = previous;
    }
    // Without the env flag the same summary is closed at 02:00.
    const ramenId = placeIdByName('拉麵職人');
    const extrasOff = loadPlaceExtras(h, [ramenId]).get(ramenId);
    const ramenRow = h.db
      .select()
      .from(places)
      .where(eq(places.id, ramenId))
      .get() as unknown as PlaceRow & { townId: string | null };
    expect(
      summarisePlace({ place: ramenRow, extras: extrasOff!, distanceM: 200 }, NOW, null).open,
    ).toBe(false);
  });

  it('dwell is an automatic 8 s with the scenario on, normal speeds with it off', () => {
    const me = xiaoqing();
    expect(STAGE_DEMO_DWELL_MS).toBe(8_000);
    expect(dwellMsForUser(h, me.user_id, true)).toBe(8_000);
    expect(dwellMsForUser(h, me.user_id, false)).toBe(180_000);
    h.sqlite.prepare('UPDATE profiles SET clock_speed = 16 WHERE user_id = ?').run(me.user_id);
    try {
      expect(dwellMsForUser(h, me.user_id, false)).toBe(11_250);
      expect(dwellMsForUser(h, me.user_id, true)).toBe(8_000);
    } finally {
      h.sqlite.prepare('UPDATE profiles SET clock_speed = 1 WHERE user_id = ?').run(me.user_id);
    }
    const previous = process.env.DEMO_SCENARIO;
    process.env.DEMO_SCENARIO = 'on';
    try {
      expect(dwellMsForUser(h, me.user_id)).toBe(8_000);
    } finally {
      if (previous === undefined) delete process.env.DEMO_SCENARIO;
      else process.env.DEMO_SCENARIO = previous;
    }
  });
});

describe('demo.resetScenario', () => {
  it('is forbidden while the scenario is off and changes nothing', async () => {
    const clock = createFakeClock(NOW);
    const presence = new PresenceStore({ clock });
    const caller = makeCaller(presence, clock, false);
    const me = xiaoqing();
    await expect(caller(me.user_id).demo.resetScenario()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(xiaoqing().total_xp).toBe(9_270);
  });

  it('restores the pristine state after mutations and preserves the session', async () => {
    const clock = createFakeClock(NOW);
    const presence = new PresenceStore({ clock });
    const caller = makeCaller(presence, clock, true);
    const me = xiaoqing();

    // Mutations a rehearsal could have made.
    const ids = createIdFactory(fixedClock(NOW), mulberry32(7));
    const sessionId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(sessionId, me.user_id, 'stage-demo-test-token', NOW, NOW, NOW + 30 * DAY_MS);
    h.sqlite
      .prepare('UPDATE profiles SET total_xp = 1, bites_balance = 2, hat = ? WHERE user_id = ?')
      .run('ramen', me.user_id);
    h.sqlite
      .prepare(
        `INSERT INTO user_items (user_id, item_id, source, acquired_at, created_at)
         VALUES (?, 'hat:ramen', 'unlock', ?, ?)`,
      )
      .run(me.user_id, NOW, NOW);
    h.sqlite
      .prepare(
        `INSERT INTO visits (id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
                             status, method, meal_id, comment, comment_at, comment_hidden, spoofed, is_mock, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'counted', 'manual', NULL, NULL, NULL, 0, 0, 0, ?)`,
      )
      .run(
        ids.next(),
        me.user_id,
        placeIdByName('拉麵職人'),
        taipeiDay(NOW),
        NOW - 60_000,
        NOW,
        NOW,
        NOW,
      );
    const azheId = userIdByHandle('azhe');
    h.sqlite
      .prepare(
        `INSERT INTO message_requests (id, from_user_id, to_user_id, intent_id, body, status, decided_at, created_at)
         VALUES (?, ?, ?, NULL, '測試', 'pending', NULL, ?)`,
      )
      .run(ids.next(), me.user_id, azheId, NOW);
    h.sqlite
      .prepare(
        `INSERT INTO jobs (id, kind, run_at, payload, dedupe_key, status, attempts, last_error, created_at)
         VALUES (?, 'mock.react', ?, '{}', NULL, 'pending', 0, NULL, ?)`,
      )
      .run(ids.next(), NOW, NOW);
    expect(xiaoqing().total_xp).toBe(1);

    const result = await caller(me.user_id).demo.resetScenario();
    expect(result).toEqual({ ok: true, scenarioAvailable: true });

    const restored = xiaoqing();
    expect(restored.total_xp).toBe(9_270);
    expect(restored.bites_balance).toBe(1_250);
    expect(restored.hat).toBeNull();
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM visits
          WHERE user_id = ? AND place_id = ? AND status = 'counted'`,
        me.user_id,
        placeIdByName('拉麵職人'),
      ),
    ).toBe(0);
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM user_items WHERE user_id = ? AND item_id = 'hat:ramen'`,
        me.user_id,
      ),
    ).toBe(0);
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM message_requests
          WHERE from_user_id = ? OR to_user_id = ?`,
        me.user_id,
        me.user_id,
      ),
    ).toBe(0);
    expect(
      scalar<number>(
        `SELECT COUNT(*) AS n FROM jobs WHERE kind LIKE 'mock.%' AND status = 'pending'`,
      ),
    ).toBe(0);
    // The signed-in session survived the reset untouched.
    expect(scalar<number>('SELECT COUNT(*) AS n FROM sessions WHERE id = ?', sessionId)).toBe(1);
    // Presence was re-seeded: me at the gate, the ghost pinned nearby.
    expect(presence.latest(me.user_id, NOW)?.lat).toBeCloseTo(GATE.lat, 9);
    const eggFix = presence.latest(userIdByHandle('danbing'), NOW);
    expect(eggFix?.lat).toBeCloseTo(STAGE_DEMO_EGG_GHOST_POINT.lat, 9);
    // And demo.get now advertises the scenario.
    const state = await caller(me.user_id).demo.get();
    expect(state.scenarioAvailable).toBe(true);
    expect(state.on).toBe(true);
  }, 60_000);
});

describe('stage-demo: pinned ghost visibility end-to-end', () => {
  const keys = deriveAppKeys('stage-demo-test-secret-0123456789ab');
  const engineKeys = { alias: keys.alias, ghost: keys.ghost, jitter: keys.jitter };

  function eggSubject(pinned: boolean): EngineSubject {
    return {
      userId: userIdByHandle('danbing'),
      mode: 'anon',
      // Her home zone sits on the pinned point: only the pinned bypass can
      // show her (the seeded DB instead parks her home >300 m away).
      homeZone: STAGE_DEMO_EGG_GHOST_POINT,
      fixes: [
        {
          lat: STAGE_DEMO_EGG_GHOST_POINT.lat,
          lng: STAGE_DEMO_EGG_GHOST_POINT.lng,
          accuracy: 10,
          at: NOW - 11 * 60_000,
        },
      ],
      restricted: false,
      displayName: '害羞的蛋餅',
      species: 'bun',
      colour: 'orig',
      hat: 'danbing',
      acc: 'napkin',
      titleKey: 'regular',
      tasteTags: [],
      reliability: null,
      schoolId: null,
      intent: {
        foodKey: 'ramen',
        untilAt: NOW + 60 * 60_000,
        seats: 2,
        audience: 'nearby',
      },
      placeNow: null,
      eatingAtDelayed: false,
      stageDemoPinned: pinned,
    };
  }

  it('engine: pinned subject is a visible ramen ghost at 02:00, unpinned is not', () => {
    const me = xiaoqing();
    const viewer = {
      userId: me.user_id,
      fix: { lat: GATE.lat, lng: GATE.lng, accuracy: 5, at: NOW - 60_000 },
      schoolId: null,
    };
    const pinnedView = viewFor(
      viewer,
      { subject: eggSubject(true), relation: 'stranger' },
      NOW,
      engineKeys,
    );
    expect(pinnedView?.kind).toBe('ghost');
    if (pinnedView?.kind === 'ghost') {
      expect(pinnedView.ghost.intent?.foodKey).toBe('ramen');
      expect(haversineM(pinnedView.ghost, STAGE_DEMO_EGG_GHOST_POINT)).toBeLessThan(300);
      expect(haversineM(pinnedView.ghost, GATE)).toBeLessThan(400);
    }
    expect(
      viewFor(viewer, { subject: eggSubject(false), relation: 'stranger' }, NOW, engineKeys),
    ).toBeNull();
    // Blocked still wins over pinned.
    expect(
      viewFor(viewer, { subject: eggSubject(true), relation: 'blocked' }, NOW, engineKeys),
    ).toBeNull();
  });

  it('snapshot: the ghost appears at 02:00 with the scenario on, and not with it off', () => {
    const clock = createFakeClock(NOW);
    const presence = new PresenceStore({ clock });
    resetStageDemoScenario(h, presence, NOW);
    const me = xiaoqing();
    const viewer = loadViewer(h, presence, me.user_id, NOW);
    const townId = scalar<string>(`SELECT id FROM towns WHERE slug = 'cycu'`);
    const bbox = {
      south: GATE.lat - 0.01,
      north: GATE.lat + 0.01,
      west: GATE.lng - 0.01,
      east: GATE.lng + 0.01,
    };

    const on = buildSnapshot({
      h,
      presence,
      viewer,
      now: NOW,
      keys: engineKeys,
      mockWorld: true,
      demoScenario: true,
      bbox,
      townId,
    });
    const eggGhost = on.ghosts.find((ghost) => ghost.intent?.foodKey === 'ramen');
    expect(eggGhost).toBeDefined();
    if (eggGhost !== undefined) {
      expect(haversineM(eggGhost, STAGE_DEMO_EGG_GHOST_POINT)).toBeLessThan(300);
      expect(haversineM(eggGhost, GATE)).toBeLessThan(400);
    }
    expect(on.nearbyCount).toBeGreaterThanOrEqual(1);
    expect(on.awayIntent?.foodKey).toBe('ramen');

    const off = buildSnapshot({
      h,
      presence,
      viewer,
      now: NOW,
      keys: engineKeys,
      mockWorld: true,
      demoScenario: false,
      bbox,
      townId,
    });
    expect(off.ghosts).toHaveLength(0);
    expect(off.nearbyCount).toBe(0);
    expect(off.awayIntent).toBeNull();
  });

  it('driver: records pinned egg fixes at 02:00 only with the scenario on', async () => {
    const clock = createFakeClock(NOW);
    const eggId = userIdByHandle('danbing');
    const hub = new EventHub({ clock });

    const presenceOff = new PresenceStore({ clock });
    const off = createMockDriver({
      h,
      clock,
      hub,
      presence: presenceOff,
      keys,
      routing: new FakeRoutingProvider(),
      mockWorld: true,
      demoScenario: false,
    });
    await off.tick();
    expect(presenceOff.latest(eggId, NOW)).toBeNull();

    const presenceOn = new PresenceStore({ clock });
    const onDriver = createMockDriver({
      h,
      clock,
      hub,
      presence: presenceOn,
      keys,
      routing: new FakeRoutingProvider(),
      mockWorld: true,
      demoScenario: true,
    });
    await onDriver.tick();
    const fix = presenceOn.latest(eggId, NOW);
    expect(fix).not.toBeNull();
    expect(fix?.lat).toBeCloseTo(STAGE_DEMO_EGG_GHOST_POINT.lat, 9);
    expect(fix?.lng).toBeCloseTo(STAGE_DEMO_EGG_GHOST_POINT.lng, 9);
    expect(fix?.at).toBe(NOW);
    onDriver.stop();
    off.stop();
  }, 60_000);
});
