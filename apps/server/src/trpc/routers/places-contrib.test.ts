/**
 * WP2.2 contribution API acceptance tests (`rules.md` §21.1, §21.2).
 *
 * Everything is read through the procedures; only place/name fixtures, reports,
 * friendships and users.role/created_at are seeded directly. Distances come
 * from `destination` and are checked against `haversineM` before they are used
 * as boundaries. Every test builds its own DB and frozen clock.
 */
import {
  ANON_CONTRIBUTOR_NAME,
  DAY_MS,
  DUPLICATE_MAX_EDIT_DISTANCE,
  EDIT_HISTORY_LIMIT,
  EDIT_POSITION_MAX_M,
  EDITS_PER_DAY,
  HOURS_CONFIRMATIONS_PER_DAY,
  NEW_ACCOUNT_MS,
  PLACES_PER_DAY,
  PLACES_PER_DAY_NEW_ACCOUNT,
  PLACE_REMOVE_WINDOW_MS,
  PLACE_TOWN_RADIUS_FACTOR,
  SHADOW_REPORT_WINDOW_MS,
  destination,
  haversineM,
  taipeiDayStart,
  type HoursInterval,
  type PlaceCreateInput,
  type PlaceHistoryItem,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { afterAll, describe, expect, it } from 'vitest';

import { TOWN } from '../../../seed/town';
import {
  BASE_HOURS,
  MON_NOW,
  TOWN_CENTER,
  addFriend,
  addUser,
  addUserReports,
  callerFor,
  closeHandles,
  insertPlace,
  limitPoint,
  newDb,
  nextId,
  placeCount,
} from './places-contrib.fixture';

type Caller = ReturnType<typeof callerFor>;

const TOWN_LIMIT_M = TOWN.radiusM * PLACE_TOWN_RADIUS_FACTOR;

afterAll(closeHandles);

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`expected ${what}`);
  return value;
}

async function expectError(
  promise: Promise<unknown>,
  code: TRPCError['code'],
  message?: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(TRPCError);
  const error = caught as TRPCError;
  expect(error.code).toBe(code);
  if (message !== undefined) expect(error.message).toBe(message);
}

function at(origin: { lat: number; lng: number }, bearing: number, distanceM: number) {
  const point = destination(origin, bearing, distanceM);
  expect(haversineM(origin, point)).toBeCloseTo(distanceM, 3);
  return point;
}

function bboxAround(point: { lat: number; lng: number }, pad = 0.005) {
  return {
    south: point.lat - pad,
    west: point.lng - pad,
    north: point.lat + pad,
    east: point.lng + pad,
  };
}

const BASE_CREATE: PlaceCreateInput = {
  name: '基準測試店',
  category: 'ramen',
  lat: TOWN_CENTER.lat,
  lng: TOWN_CENTER.lng,
  priceMin: 80,
  priceMax: 150,
  hours: BASE_HOURS,
  note: '好吃',
};

async function createBasePlace(
  caller: Caller,
  overrides: Partial<PlaceCreateInput> = {},
): Promise<string> {
  const result = await caller.places.create({ ...BASE_CREATE, ...overrides });
  if (result.kind !== 'created') throw new Error('expected the place to be created');
  return result.id;
}

function historyItem(items: readonly PlaceHistoryItem[], newValue: unknown): PlaceHistoryItem {
  return must(
    items.find((item) => JSON.stringify(item.newValue) === JSON.stringify(newValue)),
    `history item with newValue ${JSON.stringify(newValue)}`,
  );
}

// ---------------------------------------------------------------------------
// places.create
// ---------------------------------------------------------------------------

describe('places.create', () => {
  it('rejects anonymous calls to the contribution procedures', async () => {
    const h = newDb();
    const placeId = insertPlace(h, { lat: TOWN_CENTER.lat, lng: TOWN_CENTER.lng });
    const anon = callerFor(h, null);

    await expectError(anon.places.create(BASE_CREATE), 'UNAUTHORIZED');
    await expectError(
      anon.places.edit({ id: placeId, changes: { name: '匿名改名' } }),
      'UNAUTHORIZED',
    );
    await expectError(anon.places.confirmHours({ id: placeId }), 'UNAUTHORIZED');
    await expectError(anon.places.revertEdit({ editId: placeId }), 'UNAUTHORIZED');
    await expectError(anon.places.remove({ id: placeId }), 'UNAUTHORIZED');
  });

  it('keeps the place inside radius × factor: 0.99 is accepted, 1.01 is rejected', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h, { createdAt: MON_NOW - NEW_ACCOUNT_MS });
    const caller = callerFor(h, user);

    const inside = at(TOWN_CENTER, 0, TOWN_LIMIT_M * 0.99);
    const created = await caller.places.create({
      ...BASE_CREATE,
      name: '邊界內小店',
      lat: inside.lat,
      lng: inside.lng,
    });
    expect(created.kind).toBe('created');

    const outside = at(TOWN_CENTER, 180, TOWN_LIMIT_M * 1.01);
    const before = placeCount(h);
    await expectError(
      caller.places.create({
        ...BASE_CREATE,
        name: '邊界外小店',
        lat: outside.lat,
        lng: outside.lng,
      }),
      'BAD_REQUEST',
      'outside-town',
    );
    expect(placeCount(h)).toBe(before);
  });

  type DuplicateCase = { label: string; existing: string; next: string };
  const duplicateCases: DuplicateCase[] = [
    { label: 'simplified and traditional', existing: '雞排王', next: '鸡排王' },
    { label: 'full and half width', existing: 'ＫＫ漢堡', next: 'KK漢堡' },
    { label: 'spaces', existing: '阿明 麵店', next: '阿明麵店' },
    { label: 'contains', existing: '雞排王', next: '雞排王中原店' },
    { label: 'edit distance 1', existing: '雞排王', next: '雞排皇' },
  ];

  it.each(duplicateCases)('flags a $label duplicate instead of creating', async (testCase) => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    const existing = { lat: TOWN_CENTER.lat, lng: TOWN_CENTER.lng };
    const existingId = insertPlace(h, { name: testCase.existing, ...existing });
    const point = at(existing, 90, 10);
    const before = placeCount(h);

    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: testCase.next,
      lat: point.lat,
      lng: point.lng,
    });

    expect(result.kind).toBe('duplicates');
    if (result.kind !== 'duplicates') return;
    expect(result.duplicates.length).toBeGreaterThanOrEqual(1);
    expect(result.duplicates.length).toBeLessThanOrEqual(5);
    const candidate = must(
      result.duplicates.find((entry) => entry.id === existingId),
      'the existing place among the duplicates',
    );
    expect(Math.abs(candidate.distanceM - haversineM(existing, point))).toBeLessThan(0.5);
    expect(placeCount(h)).toBe(before);
  });

  it('does not flag a name at edit distance 3 with no containment', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    const existing = insertPlace(h, { name: '雞排王', ...TOWN_CENTER });
    expect(existing).toBeTruthy();
    // 雞排王 → 豆花店: three substitutions, no containment.
    expect(DUPLICATE_MAX_EDIT_DISTANCE).toBe(2);
    const point = at(TOWN_CENTER, 90, 10);
    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: '豆花店',
      lat: point.lat,
      lng: point.lng,
    });
    expect(result.kind).toBe('created');
  });

  it.each([
    { distanceM: 79, expected: 'duplicates' },
    { distanceM: 81, expected: 'created' },
    { distanceM: 120, expected: 'created' },
  ])('applies the 80 m duplicate radius at $distanceM m', async ({ distanceM, expected }) => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    insertPlace(h, { name: '同名邊界店', ...TOWN_CENTER });
    const point = at(TOWN_CENTER, 90, distanceM);
    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: '同名邊界店',
      lat: point.lat,
      lng: point.lng,
    });
    expect(result.kind).toBe(expected);
  });

  it.each([
    { label: 'closed', status: 'closed' as const },
    { label: 'deleted', status: 'deleted' as const },
  ])('does not treat a $label place as a duplicate', async ({ status }) => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    insertPlace(h, { name: '歇業老店', status, ...TOWN_CENTER });
    const point = at(TOWN_CENTER, 90, 5);
    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: '歇業老店',
      lat: point.lat,
      lng: point.lng,
    });
    expect(result.kind).toBe('created');
  });

  it('creates a duplicate when force is true', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    insertPlace(h, { name: '強制新增店', ...TOWN_CENTER });
    const before = placeCount(h);
    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: '強制新增店',
      lat: TOWN_CENTER.lat,
      lng: TOWN_CENTER.lng,
      force: true,
    });
    expect(result.kind).toBe('created');
    expect(placeCount(h)).toBe(before + 1);
  });

  it('returns at most the 5 nearest duplicates, sorted by distance', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    const distances = [60, 10, 40, 50, 20, 30];
    for (const distanceM of distances) {
      const point = at(TOWN_CENTER, 90, distanceM);
      insertPlace(h, { name: '多筆重複店', lat: point.lat, lng: point.lng });
    }
    const before = placeCount(h);
    const result = await callerFor(h, user).places.create({
      ...BASE_CREATE,
      name: '多筆重複店',
      lat: TOWN_CENTER.lat,
      lng: TOWN_CENTER.lng,
    });
    expect(result.kind).toBe('duplicates');
    if (result.kind !== 'duplicates') return;
    expect(result.duplicates).toHaveLength(5);
    const expected = [10, 20, 30, 40, 50];
    for (let index = 0; index < expected.length; index += 1) {
      const candidate = must(result.duplicates[index], `duplicate ${index}`);
      expect(Math.abs(candidate.distanceM - must(expected[index], 'distance'))).toBeLessThan(0.5);
      if (index > 0) {
        expect(candidate.distanceM).toBeGreaterThanOrEqual(
          must(result.duplicates[index - 1], 'previous duplicate').distanceM,
        );
      }
    }
    expect(placeCount(h)).toBe(before);
  });

  it('publishes a created place to other users, the map and search', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h, { displayName: '建立者' });
    const viewer = addUser(h);
    const point = at(TOWN_CENTER, 180, 120);
    const result = await callerFor(h, creator).places.create({
      ...BASE_CREATE,
      name: '新開豆花店',
      category: 'dessert',
      lat: point.lat,
      lng: point.lng,
      priceMin: 60,
      priceMax: 120,
      hours: BASE_HOURS,
      note: '招牌豆花',
    });
    expect(result.kind).toBe('created');
    if (result.kind !== 'created') return;
    const { id } = result;

    const detail = await callerFor(h, viewer).places.get({ id, lat: point.lat, lng: point.lng });
    expect(detail.name).toBe('新開豆花店');
    expect(detail.source).toBe('user');
    expect(detail.isCreator).toBe(false);
    expect(detail.status).toBe('active');
    expect(detail.hours).toEqual(BASE_HOURS);
    expect(detail.why).toBe('招牌豆花');
    expect(detail.priceMin).toBe(60);
    expect(detail.priceMax).toBe(120);
    expect(detail.hoursCheckedDaysAgo).toBe(0);

    const map = await callerFor(h, viewer).places.forMap({ bbox: bboxAround(point) });
    expect(map.items.map((item) => item.id)).toContain(id);

    const search = await callerFor(h, viewer).places.search({
      q: '新開豆花店',
      lat: point.lat,
      lng: point.lng,
    });
    expect(search.places[0]?.id).toBe(id);

    const own = await callerFor(h, creator).places.get({ id });
    expect(own.isCreator).toBe(true);
    expect(own.canRemove).toBe(true);
  });

  it('stores omitted hours as null with no hours-check anchor', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const point = at(TOWN_CENTER, 180, 220);
    const id = await createBasePlace(callerFor(h, creator), {
      name: '不確定時段店',
      lat: point.lat,
      lng: point.lng,
      hours: undefined,
    });
    const detail = await callerFor(h, creator).places.get({ id });
    expect(detail.hours).toBeNull();
    expect(detail.hoursCheckedDaysAgo).toBeNull();
    expect(detail.why).toBe('好吃');
  });

  it('limits an established account to 10 creations per Taipei day', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h, { createdAt: MON_NOW - NEW_ACCOUNT_MS });
    const caller = callerFor(h, user);

    const createdIds: string[] = [];
    for (let index = 0; index < PLACES_PER_DAY - 1; index += 1) {
      const point = limitPoint(index);
      const result = await caller.places.create({
        name: `限額店${index}`,
        category: 'snack',
        lat: point.lat,
        lng: point.lng,
      });
      expect(result.kind).toBe('created');
      if (result.kind === 'created') createdIds.push(result.id);
    }

    // A duplicate answer does not consume an allowance.
    insertPlace(h, { name: '重複既有店', ...TOWN_CENTER });
    const duplicate = await caller.places.create({
      name: '重複既有店',
      category: 'snack',
      lat: TOWN_CENTER.lat,
      lng: TOWN_CENTER.lng,
    });
    expect(duplicate.kind).toBe('duplicates');

    const tenth = limitPoint(PLACES_PER_DAY - 1);
    const last = await caller.places.create({
      name: '限額店最後',
      category: 'snack',
      lat: tenth.lat,
      lng: tenth.lng,
    });
    expect(last.kind).toBe('created');
    if (last.kind === 'created') createdIds.push(last.id);

    const eleventh = limitPoint(PLACES_PER_DAY);
    await expectError(
      caller.places.create({
        name: '限額店超出',
        category: 'snack',
        lat: eleventh.lat,
        lng: eleventh.lng,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );

    // Removing a place does not refund the allowance.
    const removable = must(createdIds[0], 'a created place');
    await caller.places.remove({ id: removable });
    await expectError(
      caller.places.create({
        name: '限額店補回',
        category: 'snack',
        lat: eleventh.lat,
        lng: eleventh.lng,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );

    const endOfDay = taipeiDayStart(MON_NOW) + DAY_MS - 1;
    await expectError(
      callerFor(h, user, endOfDay).places.create({
        name: '限額店深夜',
        category: 'snack',
        lat: eleventh.lat,
        lng: eleventh.lng,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );

    const nextDay = taipeiDayStart(MON_NOW) + DAY_MS + 1;
    const tomorrow = limitPoint(PLACES_PER_DAY + 1);
    const allowed = await callerFor(h, user, nextDay).places.create({
      name: '限額店明日',
      category: 'snack',
      lat: tomorrow.lat,
      lng: tomorrow.lng,
    });
    expect(allowed.kind).toBe('created');
  });

  it('limits a new account to 3 creations and lifts it at exactly 24 h', async () => {
    const fresh = newDb({ mock: false });
    const young = addUser(fresh, { createdAt: MON_NOW - NEW_ACCOUNT_MS + 60_000 });
    for (let index = 0; index < PLACES_PER_DAY_NEW_ACCOUNT; index += 1) {
      const point = limitPoint(index + 20);
      const result = await callerFor(fresh, young).places.create({
        name: `新帳號店${index}`,
        category: 'snack',
        lat: point.lat,
        lng: point.lng,
      });
      expect(result.kind).toBe('created');
    }
    const blockedPoint = limitPoint(30);
    await expectError(
      callerFor(fresh, young).places.create({
        name: '新帳號店超出',
        category: 'snack',
        lat: blockedPoint.lat,
        lng: blockedPoint.lng,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );

    const mature = newDb({ mock: false });
    const boundary = addUser(mature, { createdAt: MON_NOW - NEW_ACCOUNT_MS });
    for (let index = 0; index < PLACES_PER_DAY; index += 1) {
      const point = limitPoint(index);
      const result = await callerFor(mature, boundary).places.create({
        name: `成年帳號店${index}`,
        category: 'snack',
        lat: point.lat,
        lng: point.lng,
      });
      expect(result.kind).toBe('created');
    }
    const over = limitPoint(PLACES_PER_DAY);
    await expectError(
      callerFor(mature, boundary).places.create({
        name: '成年帳號店超出',
        category: 'snack',
        lat: over.lat,
        lng: over.lng,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );
  });
});

// ---------------------------------------------------------------------------
// places.edit
// ---------------------------------------------------------------------------

describe('places.edit', () => {
  it('round-trips a name edit through history and revert', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '新名字拉麵店' },
    });
    expect(result).toEqual({ applied: ['name'], held: false, closeVotes: null });

    const after = await creatorCaller.places.get({ id });
    expect(after.name).toBe('新名字拉麵店');

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the new edit');
    expect(item.field).toBe('name');
    expect(item.oldValue).toBe(before.name);
    expect(item.newValue).toBe('新名字拉麵店');

    await creatorCaller.places.revertEdit({ editId: item.editId });
    const restored = await creatorCaller.places.get({ id });
    expect(restored.name).toBe(before.name);
  });

  it('round-trips a category edit through history and revert', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { category: 'noodles' },
    });
    expect(result.applied).toEqual(['category']);
    expect((await creatorCaller.places.get({ id })).category).toBe('noodles');

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the new edit');
    expect(item.field).toBe('category');
    expect(item.oldValue).toBe(before.category);
    expect(item.newValue).toBe('noodles');

    await creatorCaller.places.revertEdit({ editId: item.editId });
    expect((await creatorCaller.places.get({ id })).category).toBe(before.category);
  });

  it('round-trips a 30 m position edit through history and revert', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });
    const target = at({ lat: before.lat, lng: before.lng }, 90, 30);

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { lat: target.lat, lng: target.lng },
    });
    expect(result.applied).toEqual(['position']);
    const after = await creatorCaller.places.get({ id });
    expect(
      haversineM({ lat: after.lat, lng: after.lng }, { lat: target.lat, lng: target.lng }),
    ).toBeLessThan(0.5);

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the new edit');
    expect(item.field).toBe('position');
    expect(item.oldValue).toEqual({ lat: before.lat, lng: before.lng });
    expect(item.newValue).toEqual({ lat: target.lat, lng: target.lng });

    await creatorCaller.places.revertEdit({ editId: item.editId });
    const restored = await creatorCaller.places.get({ id });
    expect(restored.lat).toBe(before.lat);
    expect(restored.lng).toBe(before.lng);
  });

  it('round-trips a price edit through history and revert', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { priceMin: 10, priceMax: 20 },
    });
    expect(result.applied).toEqual(['price']);
    const after = await creatorCaller.places.get({ id });
    expect(after.priceMin).toBe(10);
    expect(after.priceMax).toBe(20);

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the new edit');
    expect(item.field).toBe('price');
    expect(item.oldValue).toEqual({ min: before.priceMin, max: before.priceMax });
    expect(item.newValue).toEqual({ min: 10, max: 20 });

    await creatorCaller.places.revertEdit({ editId: item.editId });
    const restored = await creatorCaller.places.get({ id });
    expect(restored.priceMin).toBe(before.priceMin);
    expect(restored.priceMax).toBe(before.priceMax);
  });

  it('round-trips an hours array to a different array', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });
    const nextHours: HoursInterval[] = [{ weekday: 2, openMin: 600, closeMin: 720 }];

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { hours: nextHours },
    });
    expect(result.applied).toEqual(['hours']);
    expect((await creatorCaller.places.get({ id })).hours).toEqual(nextHours);

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the new edit');
    expect(item.field).toBe('hours');
    expect(item.oldValue).toEqual(before.hours);
    expect(item.newValue).toEqual(nextHours);

    await creatorCaller.places.revertEdit({ editId: item.editId });
    expect((await creatorCaller.places.get({ id })).hours).toEqual(before.hours);
  });

  it('round-trips hours to null and back', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });

    const cleared = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { hours: null },
    });
    expect(cleared.applied).toEqual(['hours']);
    expect((await creatorCaller.places.get({ id })).hours).toBeNull();

    const clearHistory = await creatorCaller.places.history({ id });
    const clearedItem = must(clearHistory.items[0], 'the clearing edit');
    expect(clearedItem.oldValue).toEqual(before.hours);
    expect(clearedItem.newValue).toBeNull();
    await creatorCaller.places.revertEdit({ editId: clearedItem.editId });
    expect((await creatorCaller.places.get({ id })).hours).toEqual(before.hours);

    const unknown = await createBasePlace(callerFor(h, creator), {
      name: '時段未知店',
      lat: at(TOWN_CENTER, 180, 240).lat,
      lng: at(TOWN_CENTER, 180, 240).lng,
      hours: undefined,
    });
    const nullBefore = await creatorCaller.places.get({ id: unknown });
    expect(nullBefore.hours).toBeNull();
    const nextHours: HoursInterval[] = [{ weekday: 3, openMin: 480, closeMin: 600 }];
    const filled = await callerFor(h, editor, MON_NOW + 2000).places.edit({
      id: unknown,
      changes: { hours: nextHours },
    });
    expect(filled.applied).toEqual(['hours']);
    expect((await creatorCaller.places.get({ id: unknown })).hours).toEqual(nextHours);
    const filledHistory = await creatorCaller.places.history({ id: unknown });
    const filledItem = must(filledHistory.items[0], 'the filling edit');
    expect(filledItem.oldValue).toBeNull();
    await creatorCaller.places.revertEdit({ editId: filledItem.editId });
    expect((await creatorCaller.places.get({ id: unknown })).hours).toBeNull();
  });

  it('round-trips a status closed by two users back to active', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const firstVoter = addUser(h);
    const secondVoter = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);

    const first = await callerFor(h, firstVoter, MON_NOW + 1000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(first).toEqual({ applied: [], held: false, closeVotes: 1 });
    expect((await creatorCaller.places.get({ id })).status).toBe('active');

    const second = await callerFor(h, secondVoter, MON_NOW + 2000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(second).toEqual({ applied: ['status'], held: false, closeVotes: 2 });
    expect((await creatorCaller.places.get({ id })).status).toBe('closed');

    const history = await creatorCaller.places.history({ id });
    const item = must(history.items[0], 'the closing edit');
    expect(item.field).toBe('status');
    expect(item.oldValue).toBe('active');
    expect(item.newValue).toBe('closed');

    await creatorCaller.places.revertEdit({ editId: item.editId });
    expect((await creatorCaller.places.get({ id })).status).toBe('active');
  });

  it('skips unchanged fields and writes no history item', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.get({ id });
    const historyBefore = await creatorCaller.places.history({ id });

    const result = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: {
        name: before.name,
        category: before.category,
        priceMin: before.priceMin,
        priceMax: before.priceMax,
        hours: before.hours,
        status: before.status,
      },
    });
    expect(result).toEqual({ applied: [], held: false, closeVotes: null });
    const historyAfter = await creatorCaller.places.history({ id });
    expect(historyAfter.items).toHaveLength(historyBefore.items.length);
  });

  it('accepts a 49.5 m move and rejects 50.5 m without changing the place', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const editorCaller = callerFor(h, editor);

    const start = { lat: TOWN_CENTER.lat, lng: TOWN_CENTER.lng };
    const near = at(start, 90, EDIT_POSITION_MAX_M - 0.5);
    const moved = await editorCaller.places.edit({
      id,
      changes: { lat: near.lat, lng: near.lng },
    });
    expect(moved.applied).toEqual(['position']);
    const afterMove = await creatorCaller.places.get({ id });
    expect(haversineM({ lat: afterMove.lat, lng: afterMove.lng }, near)).toBeLessThan(0.5);

    const far = at({ lat: afterMove.lat, lng: afterMove.lng }, 45, EDIT_POSITION_MAX_M + 0.5);
    const snapshot = { lat: afterMove.lat, lng: afterMove.lng };
    await expectError(
      editorCaller.places.edit({ id, changes: { lat: far.lat, lng: far.lng } }),
      'BAD_REQUEST',
      'too-far',
    );
    const unchanged = await creatorCaller.places.get({ id });
    expect(unchanged.lat).toBe(snapshot.lat);
    expect(unchanged.lng).toBe(snapshot.lng);

    const first = at(snapshot, 0, 40);
    expect(
      (await editorCaller.places.edit({ id, changes: { lat: first.lat, lng: first.lng } })).applied,
    ).toEqual(['position']);
    const current = await creatorCaller.places.get({ id });
    const second = at({ lat: current.lat, lng: current.lng }, 120, 40);
    expect(
      (await editorCaller.places.edit({ id, changes: { lat: second.lat, lng: second.lng } }))
        .applied,
    ).toEqual(['position']);
  });

  it('resets the hours-check anchor when hours are edited', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    const later = MON_NOW + 3 * DAY_MS;
    const laterCaller = callerFor(h, creator, later);
    expect((await laterCaller.places.get({ id })).hoursCheckedDaysAgo).toBe(3);

    const nextHours: HoursInterval[] = [{ weekday: 4, openMin: 700, closeMin: 800 }];
    const result = await callerFor(h, editor, later).places.edit({
      id,
      changes: { hours: nextHours },
    });
    expect(result.applied).toEqual(['hours']);
    const detail = await laterCaller.places.get({ id });
    expect(detail.hoursCheckedDaysAgo).toBe(0);
    expect(detail.hours).toEqual(nextHours);
  });

  it('needs two distinct users to close a place and one to reopen it', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const firstVoter = addUser(h);
    const secondVoter = addUser(h);
    const reopener = addUser(h);
    const caller = callerFor(h, creator);
    const id = await createBasePlace(caller);

    const first = await callerFor(h, firstVoter, MON_NOW + 1000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(first).toEqual({ applied: [], held: false, closeVotes: 1 });
    expect((await caller.places.get({ id })).status).toBe('active');

    const again = await callerFor(h, firstVoter, MON_NOW + 2000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(again).toEqual({ applied: [], held: false, closeVotes: 1 });
    expect((await caller.places.get({ id })).status).toBe('active');

    const second = await callerFor(h, secondVoter, MON_NOW + 3000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(second).toEqual({ applied: ['status'], held: false, closeVotes: 2 });
    expect((await caller.places.get({ id })).status).toBe('closed');

    const reopened = await callerFor(h, reopener, MON_NOW + 4000).places.edit({
      id,
      changes: { status: 'active' },
    });
    expect(reopened).toEqual({ applied: ['status'], held: false, closeVotes: null });
    expect((await caller.places.get({ id })).status).toBe('active');
  });

  it('counts a 歇業 report as a close vote', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const reporter = addUser(h);
    const closer = addUser(h);
    const caller = callerFor(h, creator);
    const id = await createBasePlace(caller);

    await callerFor(h, reporter, MON_NOW + 1000).places.report({ id, kind: 'closed' });
    const closed = await callerFor(h, closer, MON_NOW + 2000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(closed.applied).toEqual(['status']);
    expect((await caller.places.get({ id })).status).toBe('closed');
  });

  it('limits edits to 30 rows per user per Taipei day', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));

    for (let index = 0; index < EDITS_PER_DAY; index += 1) {
      const result = await callerFor(h, editor, MON_NOW + index * 1000).places.edit({
        id,
        changes: { name: `限額名字${index}` },
      });
      expect(result.applied).toEqual(['name']);
    }
    await expectError(
      callerFor(h, editor, MON_NOW + EDITS_PER_DAY * 1000).places.edit({
        id,
        changes: { name: '限額名字超出' },
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );

    const nextDay = taipeiDayStart(MON_NOW) + DAY_MS + 1;
    const allowed = await callerFor(h, editor, nextDay).places.edit({
      id,
      changes: { name: '限額名字明天' },
    });
    expect(allowed.applied).toEqual(['name']);
  });

  it('rejects a two-field edit whole when only one row of allowance is left', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));

    for (let index = 0; index < EDITS_PER_DAY - 1; index += 1) {
      await callerFor(h, editor, MON_NOW + index * 1000).places.edit({
        id,
        changes: { name: `兩欄名字${index}` },
      });
    }
    const before = await callerFor(h, creator).places.get({ id });
    await expectError(
      callerFor(h, editor, MON_NOW + EDITS_PER_DAY * 1000).places.edit({
        id,
        changes: { name: '兩欄名字最後', priceMin: 1, priceMax: 2 },
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );
    const after = await callerFor(h, creator).places.get({ id });
    expect(after.name).toBe(before.name);
    expect(after.priceMin).toBe(before.priceMin);
    expect(after.priceMax).toBe(before.priceMax);
  });

  it('returns not-found for an unknown or deleted place', async () => {
    const h = newDb({ mock: false });
    const user = addUser(h);
    const caller = callerFor(h, user);
    await expectError(
      caller.places.edit({ id: nextId(), changes: { name: '無效店名' } }),
      'NOT_FOUND',
      'not-found',
    );
    const deletedId = insertPlace(h, {
      name: '已刪除店',
      status: 'deleted',
      ...TOWN_CENTER,
    });
    await expectError(
      caller.places.edit({ id: deletedId, changes: { name: '無效店名' } }),
      'NOT_FOUND',
      'not-found',
    );
  });

  it('allows a normal user to edit a seeded mock place', async () => {
    const h = newDb({ mock: true });
    const user = addUser(h);
    const row = h.sqlite
      .prepare("SELECT id FROM places WHERE is_mock = 1 AND status = 'active' LIMIT 1")
      .get() as { id: string } | undefined;
    const id = must(row, 'a seeded mock place').id;
    const result = await callerFor(h, user).places.edit({
      id,
      changes: { name: '改名的示範店' },
    });
    expect(result.applied).toEqual(['name']);
    expect((await callerFor(h, user).places.get({ id })).name).toBe('改名的示範店');
  });

  it('refreshes search immediately after a name edit', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const viewer = addUser(h);
    const point = at(TOWN_CENTER, 90, 300);
    const id = await createBasePlace(callerFor(h, creator), {
      name: '香雞排老攤',
      lat: point.lat,
      lng: point.lng,
    });

    const beforeEdit = await callerFor(h, viewer).places.search({
      q: '香雞排老攤',
      lat: point.lat,
      lng: point.lng,
    });
    expect(beforeEdit.places.map((place) => place.id)).toContain(id);

    await callerFor(h, creator, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '甜豆花新攤' },
    });

    const oldName = await callerFor(h, viewer, MON_NOW + 2000).places.search({
      q: '香雞排老攤',
      lat: point.lat,
      lng: point.lng,
    });
    expect(oldName.places.map((place) => place.id)).not.toContain(id);
    const newName = await callerFor(h, viewer, MON_NOW + 2000).places.search({
      q: '甜豆花新攤',
      lat: point.lat,
      lng: point.lng,
    });
    expect(newName.places.map((place) => place.id)).toContain(id);
  });
});

// ---------------------------------------------------------------------------
// Shadow restriction (§5, §21.2)
// ---------------------------------------------------------------------------

describe('places.edit shadow restriction', () => {
  it('holds an edit from a user with 3 open reports from distinct reporters', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const restricted = addUser(h);
    addUserReports(h, {
      targetUserId: restricted,
      reporterIds: [addUser(h), addUser(h), addUser(h)],
    });
    const creatorCaller = callerFor(h, creator);
    const id = await createBasePlace(creatorCaller);
    const before = await creatorCaller.places.history({ id });

    const result = await callerFor(h, restricted, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '被遮蔽的改名' },
    });
    expect(result).toEqual({ applied: [], held: true, closeVotes: null });
    expect((await creatorCaller.places.get({ id })).name).toBe(BASE_CREATE.name);

    const after = await creatorCaller.places.history({ id });
    expect(after.items).toHaveLength(before.items.length);
    expect(after.items.some((item) => item.newValue === '被遮蔽的改名')).toBe(false);
  });

  it('does not restrict a user with only 2 reporters', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const user = addUser(h);
    addUserReports(h, { targetUserId: user, reporterIds: [addUser(h), addUser(h)] });
    const id = await createBasePlace(callerFor(h, creator));
    const result = await callerFor(h, user, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '正常改名店' },
    });
    expect(result).toEqual({ applied: ['name'], held: false, closeVotes: null });
  });

  it('counts distinct reporters, not reports', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const user = addUser(h);
    const reporter = addUser(h);
    addUserReports(h, { targetUserId: user, reporterIds: [reporter, reporter, reporter] });
    const id = await createBasePlace(callerFor(h, creator));
    const result = await callerFor(h, user, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '正常改名店' },
    });
    expect(result).toEqual({ applied: ['name'], held: false, closeVotes: null });
  });

  it('ignores reports older than the 7 day window', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const user = addUser(h);
    addUserReports(h, {
      targetUserId: user,
      reporterIds: [addUser(h), addUser(h), addUser(h)],
      createdAt: MON_NOW - SHADOW_REPORT_WINDOW_MS - 1,
    });
    const id = await createBasePlace(callerFor(h, creator));
    const result = await callerFor(h, user, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '正常改名店' },
    });
    expect(result).toEqual({ applied: ['name'], held: false, closeVotes: null });
  });
});

// ---------------------------------------------------------------------------
// places.confirmHours
// ---------------------------------------------------------------------------

describe('places.confirmHours', () => {
  it('resets the anchor without changing hours or logging history', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const checker = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    const later = MON_NOW + 3 * DAY_MS;
    expect((await callerFor(h, creator, later).places.get({ id })).hoursCheckedDaysAgo).toBe(3);
    const before = await callerFor(h, creator).places.history({ id });

    const result = await callerFor(h, checker, later).places.confirmHours({ id });
    expect(result).toEqual({ hoursCheckedAt: later });

    const detail = await callerFor(h, creator, later).places.get({ id });
    expect(detail.hoursCheckedDaysAgo).toBe(0);
    expect(detail.hours).toEqual(BASE_HOURS);
    const after = await callerFor(h, creator).places.history({ id });
    expect(after.items).toHaveLength(before.items.length);
  });

  it('limits confirmations to 30 per user per Taipei day', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const checker = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));

    for (let index = 0; index < HOURS_CONFIRMATIONS_PER_DAY; index += 1) {
      const result = await callerFor(h, checker, MON_NOW + index * 1000).places.confirmHours({
        id,
      });
      expect(result.hoursCheckedAt).toBe(MON_NOW + index * 1000);
    }
    await expectError(
      callerFor(h, checker, MON_NOW + HOURS_CONFIRMATIONS_PER_DAY * 1000).places.confirmHours({
        id,
      }),
      'TOO_MANY_REQUESTS',
      'daily-limit',
    );
  });
});

// ---------------------------------------------------------------------------
// places.history
// ---------------------------------------------------------------------------

describe('places.history', () => {
  it('returns the newest 20 edits newest first', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    const total = EDIT_HISTORY_LIMIT + 5;

    for (let index = 0; index < total; index += 1) {
      const result = await callerFor(h, editor, MON_NOW + index * 1000).places.edit({
        id,
        changes: { name: `歷史店${index}` },
      });
      expect(result.applied).toEqual(['name']);
    }

    const history = await callerFor(h, creator).places.history({ id });
    expect(history.items).toHaveLength(EDIT_HISTORY_LIMIT);
    for (let index = 0; index < EDIT_HISTORY_LIMIT; index += 1) {
      const editIndex = total - 1 - index;
      const item = must(history.items[index], `history item ${index}`);
      expect(item.field).toBe('name');
      expect(item.newValue).toBe(`歷史店${editIndex}`);
      expect(item.at).toBe(MON_NOW + editIndex * 1000);
    }
    expect(must(history.items[0], 'newest item').oldValue).toBe(`歷史店${total - 2}`);
  });

  it('logs each field with the values that were sent', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    const before = await callerFor(h, creator).places.get({ id });
    const nextHours: HoursInterval[] = [{ weekday: 5, openMin: 540, closeMin: 660 }];
    const target = at({ lat: before.lat, lng: before.lng }, 90, 30);

    const edits: Array<() => Promise<unknown>> = [
      () =>
        callerFor(h, editor, MON_NOW + 1000).places.edit({ id, changes: { name: '紀錄名字店' } }),
      () =>
        callerFor(h, editor, MON_NOW + 2000).places.edit({
          id,
          changes: { category: 'noodles' },
        }),
      () =>
        callerFor(h, editor, MON_NOW + 3000).places.edit({
          id,
          changes: { priceMin: 5, priceMax: 9 },
        }),
      () =>
        callerFor(h, editor, MON_NOW + 4000).places.edit({
          id,
          changes: { lat: target.lat, lng: target.lng },
        }),
      () => callerFor(h, editor, MON_NOW + 5000).places.edit({ id, changes: { hours: nextHours } }),
    ];
    for (const run of edits) await run();

    const items = (await callerFor(h, creator).places.history({ id })).items;
    const hoursItem = must(items[0], 'hours item');
    expect(hoursItem.field).toBe('hours');
    expect(hoursItem.oldValue).toEqual(before.hours);
    expect(hoursItem.newValue).toEqual(nextHours);

    const positionItem = must(items[1], 'position item');
    expect(positionItem.field).toBe('position');
    expect(positionItem.oldValue).toEqual({ lat: before.lat, lng: before.lng });
    expect(positionItem.newValue).toEqual({ lat: target.lat, lng: target.lng });

    const priceItem = must(items[2], 'price item');
    expect(priceItem.field).toBe('price');
    expect(priceItem.oldValue).toEqual({ min: before.priceMin, max: before.priceMax });
    expect(priceItem.newValue).toEqual({ min: 5, max: 9 });

    const categoryItem = must(items[3], 'category item');
    expect(categoryItem.field).toBe('category');
    expect(categoryItem.oldValue).toBe(before.category);
    expect(categoryItem.newValue).toBe('noodles');

    const nameItem = must(items[4], 'name item');
    expect(nameItem.field).toBe('name');
    expect(nameItem.oldValue).toBe(before.name);
    expect(nameItem.newValue).toBe('紀錄名字店');
  });

  it('marks byMe and canRevert for the right viewers and after a revert', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h, { displayName: '編輯者' });
    const admin = addUser(h, { role: 'admin' });
    const stranger = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '檢視名字店' },
    });

    const asEditor = historyItem(
      (await callerFor(h, editor).places.history({ id })).items,
      '檢視名字店',
    );
    expect(asEditor.byMe).toBe(true);
    expect(asEditor.byName).toBe('編輯者');
    expect(asEditor.canRevert).toBe(false);
    expect(asEditor.reverted).toBe(false);

    const asCreator = historyItem(
      (await callerFor(h, creator).places.history({ id })).items,
      '檢視名字店',
    );
    expect(asCreator.byMe).toBe(false);
    expect(asCreator.canRevert).toBe(true);

    const asAdmin = historyItem(
      (await callerFor(h, admin).places.history({ id })).items,
      '檢視名字店',
    );
    expect(asAdmin.canRevert).toBe(true);

    const asStranger = historyItem(
      (await callerFor(h, stranger).places.history({ id })).items,
      '檢視名字店',
    );
    expect(asStranger.canRevert).toBe(false);

    await callerFor(h, creator).places.revertEdit({ editId: asCreator.editId });
    const reverted = historyItem(
      (await callerFor(h, creator).places.history({ id })).items,
      '檢視名字店',
    );
    expect(reverted.reverted).toBe(true);
    expect(reverted.canRevert).toBe(false);
  });

  it('shows the editor name only to the editor, friends and anonymous never', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h, { displayName: '編輯者' });
    const friend = addUser(h);
    addFriend(h, editor, friend);
    const stranger = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '朋友名字店' },
    });

    expect(
      historyItem((await callerFor(h, editor).places.history({ id })).items, '朋友名字店').byName,
    ).toBe('編輯者');
    const friendItem = historyItem(
      (await callerFor(h, friend).places.history({ id })).items,
      '朋友名字店',
    );
    expect(friendItem.byName).toBe('編輯者');
    expect(friendItem.byMe).toBe(false);
    expect(
      historyItem((await callerFor(h, stranger).places.history({ id })).items, '朋友名字店').byName,
    ).toBe(ANON_CONTRIBUTOR_NAME);
    expect(
      historyItem((await callerFor(h, null).places.history({ id })).items, '朋友名字店').byName,
    ).toBe(ANON_CONTRIBUTOR_NAME);
  });

  it('applies the same name rule to createdByName', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h, { displayName: '建立者' });
    const friend = addUser(h);
    addFriend(h, creator, friend);
    const stranger = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));

    expect((await callerFor(h, creator).places.get({ id })).createdByName).toBe('建立者');
    expect((await callerFor(h, friend).places.get({ id })).createdByName).toBe('建立者');
    expect((await callerFor(h, stranger).places.get({ id })).createdByName).toBe(
      ANON_CONTRIBUTOR_NAME,
    );
    expect((await callerFor(h, null).places.get({ id })).createdByName).toBe(ANON_CONTRIBUTOR_NAME);
  });
});

// ---------------------------------------------------------------------------
// places.revertEdit
// ---------------------------------------------------------------------------

describe('places.revertEdit', () => {
  it('refuses a non-creator', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '不可還原店' },
    });
    const item = must((await callerFor(h, editor).places.history({ id })).items[0], 'edit');
    await expectError(
      callerFor(h, editor).places.revertEdit({ editId: item.editId }),
      'FORBIDDEN',
      'not-allowed',
    );
  });

  it('lets an admin revert an edit on a mock place with no creator', async () => {
    const h = newDb({ mock: false });
    const editor = addUser(h);
    const admin = addUser(h, { role: 'admin' });
    const id = insertPlace(h, {
      name: '示範老店',
      source: 'mock',
      createdBy: null,
      ...TOWN_CENTER,
    });
    const edit = await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '示範老店改名' },
    });
    expect(edit.applied).toEqual(['name']);
    const item = must((await callerFor(h, admin).places.history({ id })).items[0], 'edit');

    await expectError(
      callerFor(h, editor).places.revertEdit({ editId: item.editId }),
      'FORBIDDEN',
      'not-allowed',
    );
    await callerFor(h, admin).places.revertEdit({ editId: item.editId });
    expect((await callerFor(h, admin).places.get({ id })).name).toBe('示範老店');
  });

  it('refuses a stale revert until the newer edit is reverted first', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const caller = callerFor(h, creator);
    const id = await createBasePlace(caller);

    await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '第一版店名' },
    });
    await callerFor(h, editor, MON_NOW + 2000).places.edit({
      id,
      changes: { name: '第二版店名' },
    });
    const items = (await caller.places.history({ id })).items;
    const first = historyItem(items, '第一版店名');
    const second = historyItem(items, '第二版店名');

    await expectError(
      caller.places.revertEdit({ editId: first.editId }),
      'CONFLICT',
      'stale-revert',
    );
    expect((await caller.places.get({ id })).name).toBe('第二版店名');

    await caller.places.revertEdit({ editId: second.editId });
    expect((await caller.places.get({ id })).name).toBe('第一版店名');
    await caller.places.revertEdit({ editId: first.editId });
    expect((await caller.places.get({ id })).name).toBe(BASE_CREATE.name);
  });

  it('refuses to revert the same edit twice', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const editor = addUser(h);
    const caller = callerFor(h, creator);
    const id = await createBasePlace(caller);
    await callerFor(h, editor, MON_NOW + 1000).places.edit({
      id,
      changes: { name: '還原一次店' },
    });
    const item = must((await caller.places.history({ id })).items[0], 'edit');

    await caller.places.revertEdit({ editId: item.editId });
    await expectError(
      caller.places.revertEdit({ editId: item.editId }),
      'BAD_REQUEST',
      'already-reverted',
    );
  });
});

// ---------------------------------------------------------------------------
// places.remove
// ---------------------------------------------------------------------------

describe('places.remove', () => {
  it('lets the creator remove within the window; the place disappears everywhere', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const viewer = addUser(h);
    const point = at(TOWN_CENTER, 180, 150);
    const id = await createBasePlace(callerFor(h, creator), {
      name: '即將移除店',
      lat: point.lat,
      lng: point.lng,
    });

    await callerFor(h, creator, MON_NOW + PLACE_REMOVE_WINDOW_MS - 1).places.remove({ id });

    await expectError(callerFor(h, viewer).places.get({ id }), 'NOT_FOUND');
    const map = await callerFor(h, viewer).places.forMap({ bbox: bboxAround(point) });
    expect(map.items.map((item) => item.id)).not.toContain(id);
    const search = await callerFor(h, viewer).places.search({
      q: '即將移除店',
      lat: point.lat,
      lng: point.lng,
    });
    expect(search.places.map((place) => place.id)).not.toContain(id);
  });

  it('refuses the creator one millisecond after the window', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    await expectError(
      callerFor(h, creator, MON_NOW + PLACE_REMOVE_WINDOW_MS + 1).places.remove({ id }),
      'FORBIDDEN',
      'not-allowed',
    );
  });

  it('refuses another user', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const other = addUser(h);
    const id = await createBasePlace(callerFor(h, creator));
    await expectError(callerFor(h, other, MON_NOW + 1000).places.remove({ id }), 'FORBIDDEN');
  });

  it('lets an admin remove a place at any time', async () => {
    const h = newDb({ mock: false });
    const creator = addUser(h);
    const admin = addUser(h, { role: 'admin' });
    const id = await createBasePlace(callerFor(h, creator));
    await callerFor(h, admin, MON_NOW + 2 * PLACE_REMOVE_WINDOW_MS).places.remove({ id });
    await expectError(callerFor(h, admin).places.get({ id }), 'NOT_FOUND');
  });
});
