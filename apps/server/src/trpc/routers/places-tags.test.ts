/**
 * WP2.7 crowd-tag and comment acceptance tests (`rules.md` §21.3, §21.4 and
 * the card/visibility rules in §20.4). Lists and order are checked against a
 * reference filter/sort of the same fixtures, never hand-written arrays.
 */
import {
  ANON_CONTRIBUTOR_NAME,
  COMMENT_CARD_COUNT,
  COMMENTS_PAGE_SIZE,
  CROWD_TAGS,
  CROWD_TAG_MIN_VOTES,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  type CrowdTag,
  type CrowdTagCount,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { TOWN } from '../../../seed/town';
import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = Date.parse('2026-12-07T12:00:00+08:00');

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function newDb(): DbHandle {
  const h = createTestDb();
  seedBase(h);
  handles.push(h);
  return h;
}

type Caller = ReturnType<typeof appRouter.createCaller>;

function callerFor(
  h: DbHandle,
  userId: string | null,
  opts: { now?: number; mockWorld?: boolean } = {},
): Caller {
  const clock = createFakeClock(opts.now ?? NOW);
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
    mockWorld: opts.mockWorld,
  };
  return appRouter.createCaller(ctx);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let fixtureSerial = 0;
const fixtureIds = createIdFactory(fixedClock(NOW), mulberry32(0x74616773));

interface PersonOptions {
  name?: string;
  species?: string;
  colour?: string;
  hat?: string | null;
  acc?: string | null;
  mockVisible?: boolean;
  isMock?: boolean;
}

function createPerson(h: DbHandle, opts: PersonOptions = {}): string {
  fixtureSerial += 1;
  const userId = createUserWithProfile(h.sqlite, opts.isMock === true ? { is_mock: 1 } : {});
  h.sqlite
    .prepare(
      'UPDATE profiles SET display_name = ?, species = ?, colour = ?, hat = ?, acc = ?, mock_visible = ? WHERE user_id = ?',
    )
    .run(
      opts.name ?? `測試人 ${fixtureSerial}`,
      opts.species ?? 'pig',
      opts.colour ?? 'orig',
      opts.hat ?? null,
      opts.acc ?? null,
      opts.mockVisible === false ? 0 : 1,
      userId,
    );
  return userId;
}

function addFriend(h: DbHandle, a: string, b: string): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: NOW,
  });
}

function insertPlace(
  h: DbHandle,
  opts: { lat?: number; lng?: number; soloShare?: number | null; status?: string } = {},
): string {
  fixtureSerial += 1;
  const id = fixtureIds.next();
  const name = `測試店 ${fixtureSerial}`;
  insertRow(h.sqlite, 'places', {
    id,
    town_id: null,
    name,
    category: 'ramen',
    lat: opts.lat ?? TOWN.center.lat,
    lng: opts.lng ?? TOWN.center.lng,
    address: null,
    price_min: 50,
    price_max: 100,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating: 4,
    rating_count: 100,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'mock',
    hours_raw: null,
    hours_checked_at: NOW,
    status: opts.status ?? 'active',
    why: null,
    search_name: name,
    search_initials: '',
    is_mock: 1,
    updated_at: NOW,
    created_at: NOW,
  });
  if (opts.soloShare !== undefined) {
    insertRow(h.sqlite, 'place_stats', {
      place_id: id,
      visitors_180d: 20,
      returners_180d: 10,
      revisit_rate: 0.5,
      score: 0.5,
      stamps_7d: 0,
      solo_share: opts.soloShare,
      updated_at: NOW,
      created_at: NOW,
    });
  }
  return id;
}

interface CommentOptions {
  placeId: string;
  userId: string;
  visitDay?: string;
  comment: string | null;
  commentAt: number | null;
  hidden?: boolean;
  status?: string;
  isMock?: boolean;
}

function insertComment(h: DbHandle, opts: CommentOptions): string {
  const id = fixtureIds.next();
  const at = opts.commentAt ?? NOW;
  insertRow(h.sqlite, 'visits', {
    id,
    user_id: opts.userId,
    place_id: opts.placeId,
    visit_day: opts.visitDay ?? '2026-12-01',
    arrived_at: at - 180_000,
    pressed_at: at,
    counted_at: at,
    status: opts.status ?? 'counted',
    method: 'auto',
    meal_id: null,
    comment: opts.comment,
    comment_at: opts.commentAt,
    comment_hidden: opts.hidden === true ? 1 : 0,
    spoofed: 0,
    is_mock: opts.isMock === true ? 1 : 0,
    created_at: at,
  });
  return id;
}

function tagOf(tags: readonly CrowdTagCount[], key: CrowdTag): CrowdTagCount {
  const found = tags.find((tag) => tag.key === key);
  if (found === undefined) throw new Error(`missing crowd tag ${key}`);
  return found;
}

function nearbyIds(items: ReadonlyArray<{ id: string }>): string[] {
  return items.map((item) => item.id);
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

describe('places.vote: tag catalog', () => {
  it('always returns the six crowd tags in catalog order', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const detail = await callerFor(h, null).places.get({ id: placeId });

    expect(detail.tags.map((tag) => tag.key)).toEqual(CROWD_TAGS.map((tag) => tag.key));
    for (const tag of detail.tags) {
      expect(tag.votes).toBe(0);
      expect(tag.mine).toBe(false);
      expect(tag.shown).toBe(false);
    }
  });

  it('toggles my vote idempotently and reports mine per viewer', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const alice = createPerson(h, { name: '愛麗絲' });
    const bob = createPerson(h, { name: '巴布' });
    const aliceCaller = callerFor(h, alice);
    const bobCaller = callerFor(h, bob);

    const on = await aliceCaller.places.vote({ id: placeId, tagKey: 'solo_ok', on: true });
    expect(tagOf(on.tags, 'solo_ok')).toEqual({
      key: 'solo_ok',
      votes: 1,
      mine: true,
      shown: false,
    });
    const detail = await aliceCaller.places.get({ id: placeId });
    expect(tagOf(detail.tags, 'solo_ok')).toMatchObject({ votes: 1, mine: true });
    const bobView = await bobCaller.places.get({ id: placeId });
    expect(tagOf(bobView.tags, 'solo_ok')).toMatchObject({ votes: 1, mine: false });

    const again = await aliceCaller.places.vote({ id: placeId, tagKey: 'solo_ok', on: true });
    expect(tagOf(again.tags, 'solo_ok')).toMatchObject({ votes: 1, mine: true });

    const off = await aliceCaller.places.vote({ id: placeId, tagKey: 'solo_ok', on: false });
    expect(tagOf(off.tags, 'solo_ok')).toEqual({
      key: 'solo_ok',
      votes: 0,
      mine: false,
      shown: false,
    });

    const offAgain = await aliceCaller.places.vote({ id: placeId, tagKey: 'solo_ok', on: false });
    expect(tagOf(offAgain.tags, 'solo_ok')).toMatchObject({ votes: 0, mine: false });
  });

  it('shows a tag from three distinct voters and hides it again at two', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const alice = callerFor(h, createPerson(h));
    const bob = callerFor(h, createPerson(h));
    const carol = callerFor(h, createPerson(h));

    await alice.places.vote({ id: placeId, tagKey: 'socket', on: true });
    await bob.places.vote({ id: placeId, tagKey: 'socket', on: true });

    const two = await carol.places.get({ id: placeId });
    expect(tagOf(two.tags, 'socket')).toMatchObject({
      votes: 2,
      mine: false,
      shown: false,
    });
    expect(CROWD_TAG_MIN_VOTES).toBe(3);

    const third = await carol.places.vote({ id: placeId, tagKey: 'socket', on: true });
    expect(tagOf(third.tags, 'socket')).toMatchObject({
      votes: 3,
      mine: true,
      shown: true,
    });

    const back = await carol.places.vote({ id: placeId, tagKey: 'socket', on: false });
    expect(tagOf(back.tags, 'socket')).toMatchObject({
      votes: 2,
      mine: false,
      shown: false,
    });
  });

  it('exposes topTag on nearby only from three votes', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const alice = callerFor(h, createPerson(h));
    const bob = callerFor(h, createPerson(h));
    const carol = callerFor(h, createPerson(h));
    const anon = callerFor(h, null);
    const origin = { lat: TOWN.center.lat, lng: TOWN.center.lng };

    await alice.places.vote({ id: placeId, tagKey: 'no_queue', on: true });
    await bob.places.vote({ id: placeId, tagKey: 'no_queue', on: true });
    const two = await anon.places.nearby({ ...origin, radiusM: 500, limit: 50 });
    const twoItem = two.items.find((item) => item.id === placeId);
    expect(twoItem).toBeDefined();
    expect(twoItem?.topTag).toBeNull();

    await carol.places.vote({ id: placeId, tagKey: 'no_queue', on: true });
    const three = await anon.places.nearby({ ...origin, radiusM: 500, limit: 50 });
    const threeItem = three.items.find((item) => item.id === placeId);
    expect(threeItem?.topTag).toEqual({ key: 'no_queue', votes: 3 });
  });
});

describe('places.nearby: quick filters', () => {
  it('uses solo_ok votes or solo_share for 一個人吃', async () => {
    const h = newDb();
    const belowShare = insertPlace(h, { soloShare: 0.49 });
    const atBoundary = insertPlace(h, { soloShare: 0.5 });
    const byVotes = insertPlace(h, { soloShare: 0 });
    const voters = [createPerson(h), createPerson(h), createPerson(h)].map((id) =>
      callerFor(h, id),
    );

    for (const voter of voters.slice(0, 2)) {
      await voter.places.vote({ id: belowShare, tagKey: 'solo_ok', on: true });
    }
    for (const voter of voters) {
      await voter.places.vote({ id: byVotes, tagKey: 'solo_ok', on: true });
    }

    const anon = callerFor(h, null);
    const { items } = await anon.places.nearby({
      lat: TOWN.center.lat,
      lng: TOWN.center.lng,
      radiusM: 500,
      limit: 50,
      solo: true,
    });
    const ids = nearbyIds(items);
    expect(ids).not.toContain(belowShare);
    expect(ids).toContain(atBoundary);
    expect(ids).toContain(byVotes);
  });

  it('uses no_queue votes for 不用排隊', async () => {
    const h = newDb();
    const twoVotes = insertPlace(h);
    const threeVotes = insertPlace(h);
    const voters = [createPerson(h), createPerson(h), createPerson(h)].map((id) =>
      callerFor(h, id),
    );

    for (const voter of voters.slice(0, 2)) {
      await voter.places.vote({ id: twoVotes, tagKey: 'no_queue', on: true });
    }
    for (const voter of voters) {
      await voter.places.vote({ id: threeVotes, tagKey: 'no_queue', on: true });
    }

    const anon = callerFor(h, null);
    const { items } = await anon.places.nearby({
      lat: TOWN.center.lat,
      lng: TOWN.center.lng,
      radiusM: 500,
      limit: 50,
      noQueue: true,
    });
    const ids = nearbyIds(items);
    expect(ids).not.toContain(twoVotes);
    expect(ids).toContain(threeVotes);
  });
});

describe('places.vote: errors', () => {
  it('rejects anonymous votes', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    await expect(
      callerFor(h, null).places.vote({ id: placeId, tagKey: 'solo_ok', on: true }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects unknown, hidden and invalid-target votes', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const closed = insertPlace(h, { status: 'closed' });
    const caller = callerFor(h, createPerson(h));

    await expect(
      caller.places.vote({ id: fixtureIds.next(), tagKey: 'solo_ok', on: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'not-found' });

    await expect(
      caller.places.vote({ id: closed, tagKey: 'solo_ok', on: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'not-found' });

    await expect(
      caller.places.vote({ id: placeId, tagKey: 'bogus' as CrowdTag, on: true }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

describe('places.comments: listing and card', () => {
  it('lists only visible comments on counted visits of that place', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const otherPlace = insertPlace(h);
    const user = createPerson(h);
    const anon = callerFor(h, null);

    insertComment(h, { placeId, userId: user, comment: '看的到', commentAt: NOW });
    insertComment(h, {
      placeId,
      userId: user,
      visitDay: '2026-12-02',
      comment: '被檢舉',
      commentAt: NOW - 1_000,
      hidden: true,
    });
    insertComment(h, {
      placeId,
      userId: user,
      visitDay: '2026-12-03',
      comment: '久坐中',
      commentAt: NOW - 2_000,
      status: 'dwelling',
    });
    insertComment(h, {
      placeId,
      userId: user,
      visitDay: '2026-12-04',
      comment: '已作廢',
      commentAt: NOW - 3_000,
      status: 'voided',
    });
    insertComment(h, {
      placeId: otherPlace,
      userId: user,
      comment: '別的店',
      commentAt: NOW - 4_000,
    });
    insertComment(h, {
      placeId,
      userId: user,
      visitDay: '2026-12-05',
      comment: null,
      commentAt: null,
    });

    const page = await anon.places.comments({ id: placeId });
    expect(page.items.map((item) => item.text)).toEqual(['看的到']);

    const detail = await anon.places.get({ id: placeId });
    expect(detail.comments.map((item) => item.text)).toEqual(['看的到']);
    expect(detail.commentCount).toBe(1);
  });

  it('orders by comment time then visit id, and the card shows the latest three', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const user = createPerson(h);

    const fixtures = [
      { id: '', text: '舊', commentAt: NOW - 5_000 },
      { id: '', text: '中一', commentAt: NOW - 2_000 },
      { id: '', text: '中二', commentAt: NOW - 2_000 },
      { id: '', text: '新', commentAt: NOW },
      { id: '', text: '更舊', commentAt: NOW - 9_000 },
    ];
    for (const [index, fixture] of fixtures.entries()) {
      fixture.id = insertComment(h, {
        placeId,
        userId: user,
        visitDay: `2026-12-${String(index + 10)}`,
        comment: fixture.text,
        commentAt: fixture.commentAt,
      });
    }
    const oracle = [...fixtures].sort(
      (a, b) => b.commentAt - a.commentAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );

    const anon = callerFor(h, null);
    const page = await anon.places.comments({ id: placeId, limit: 50 });
    expect(page.items.map((item) => item.text)).toEqual(oracle.map((item) => item.text));

    const detail = await anon.places.get({ id: placeId });
    expect(detail.comments.map((item) => item.text)).toEqual(
      oracle.slice(0, COMMENT_CARD_COUNT).map((item) => item.text),
    );
    expect(detail.commentCount).toBe(oracle.length);
  });

  it('paginates every listed comment exactly once in order', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const user = createPerson(h);
    const anon = callerFor(h, null);
    const total = 47;

    const fixtures: Array<{ id: string; text: string; commentAt: number }> = [];
    for (let i = 0; i < total; i += 1) {
      fixtures.push({
        id: insertComment(h, {
          placeId,
          userId: user,
          visitDay: `day-${i}`,
          comment: `留言 ${i}`,
          commentAt: NOW - (i % 7) * 1_000,
        }),
        text: `留言 ${i}`,
        commentAt: NOW - (i % 7) * 1_000,
      });
    }
    const oracle = [...fixtures].sort(
      (a, b) => b.commentAt - a.commentAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );

    const defaultPage = await anon.places.comments({ id: placeId });
    expect(defaultPage.items).toHaveLength(COMMENTS_PAGE_SIZE);
    expect(defaultPage.nextCursor).not.toBeNull();

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page = await anon.places.comments(
        cursor === null ? { id: placeId, limit: 10 } : { id: placeId, limit: 10, cursor },
      );
      seen.push(...page.items.map((item) => item.text));
      pages += 1;
      expect(pages).toBeLessThanOrEqual(Math.ceil(total / 10));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }

    expect(pages).toBe(Math.ceil(total / 10));
    expect(seen).toEqual(oracle.map((item) => item.text));
    expect(new Set(seen).size).toBe(total);
  });
});

describe('places.comments: labels', () => {
  it('names me, my friends and everyone else by the anonymous name', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const viewer = createPerson(h, {
      name: '我',
      species: 'taro',
      colour: 'matcha',
      hat: null,
      acc: null,
    });
    const friend = createPerson(h, { name: '好友', species: 'corn', colour: 'boba' });
    const stranger = createPerson(h, { name: '路人', species: 'bun', colour: 'mango' });
    addFriend(h, viewer, friend);

    insertComment(h, { placeId, userId: viewer, comment: '我的留言', commentAt: NOW });
    insertComment(h, {
      placeId,
      userId: friend,
      visitDay: '2026-12-02',
      comment: '好友留言',
      commentAt: NOW - 1_000,
    });
    insertComment(h, {
      placeId,
      userId: stranger,
      visitDay: '2026-12-03',
      comment: '陌生人留言',
      commentAt: NOW - 2_000,
    });

    const mine = await callerFor(h, viewer).places.comments({ id: placeId, limit: 50 });
    const byText = (text: string) => mine.items.find((item) => item.text === text);

    expect(byText('我的留言')).toMatchObject({
      name: '我',
      isMe: true,
      isFriend: false,
      species: 'taro',
      colour: 'matcha',
      hat: null,
      acc: null,
    });
    expect(byText('好友留言')).toMatchObject({
      name: '好友',
      isMe: false,
      isFriend: true,
      species: 'corn',
      colour: 'boba',
    });
    expect(byText('陌生人留言')).toMatchObject({
      name: ANON_CONTRIBUTOR_NAME,
      isMe: false,
      isFriend: false,
      species: 'bun',
      colour: 'mango',
    });

    const anonymous = await callerFor(h, null).places.comments({ id: placeId, limit: 50 });
    expect(anonymous.items).toHaveLength(3);
    for (const item of anonymous.items) {
      expect(item.name).toBe(ANON_CONTRIBUTOR_NAME);
      expect(item.isMe).toBe(false);
      expect(item.isFriend).toBe(false);
    }
  });
});

describe('places.comments: 示範資料', () => {
  it('hides mock commenters from a viewer with the switch off and when MOCK_WORLD is off', async () => {
    const h = newDb();
    const placeId = insertPlace(h);
    const mockViewerOff = createPerson(h, { mockVisible: false });
    const mockViewerOn = createPerson(h, { mockVisible: true });
    const mockUser = createPerson(h, { isMock: true, name: '示範朋友' });
    const realUser = createPerson(h, { name: '真人' });

    insertComment(h, {
      placeId,
      userId: mockUser,
      comment: '示範留言',
      commentAt: NOW,
      isMock: true,
    });
    insertComment(h, {
      placeId,
      userId: realUser,
      visitDay: '2026-12-02',
      comment: '真人留言',
      commentAt: NOW - 1_000,
    });

    const texts = (items: ReadonlyArray<{ text: string }>) => items.map((item) => item.text).sort();

    const hidden = await callerFor(h, mockViewerOff).places.comments({ id: placeId });
    expect(texts(hidden.items)).toEqual(['真人留言']);
    const hiddenDetail = await callerFor(h, mockViewerOff).places.get({ id: placeId });
    expect(hiddenDetail.commentCount).toBe(1);
    expect(texts(hiddenDetail.comments)).toEqual(['真人留言']);

    const shown = await callerFor(h, mockViewerOn).places.comments({ id: placeId });
    expect(texts(shown.items)).toEqual(['真人留言', '示範留言'].sort());

    const anonymous = await callerFor(h, null).places.comments({ id: placeId });
    expect(texts(anonymous.items)).toEqual(['真人留言', '示範留言'].sort());

    const worldOff = await callerFor(h, null, { mockWorld: false }).places.comments({
      id: placeId,
    });
    expect(texts(worldOff.items)).toEqual(['真人留言']);
    const worldOffSigned = await callerFor(h, mockViewerOn, { mockWorld: false }).places.comments({
      id: placeId,
    });
    expect(texts(worldOffSigned.items)).toEqual(['真人留言']);
  });
});
