/**
 * WP4.2 open tables (§8.7, §8.9): the eligibility matrix, stranger privacy on
 * `table`/`joinable`, the request/approve/decline flow, the 見面之前 ack, and
 * friends' intents. Every meal is inserted; every action is an HTTP call.
 */
import {
  MEAL_ERRORS,
  destination,
  taipeiDay,
  type MealJoinableOutput,
  type MealRequestJoinOutput,
  type MealTableOutput,
  type MealTableSummary,
  type MealView,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addBlock,
  addFriend,
  addMealChat,
  addMealMemberRow,
  addMealRow,
  addPlaceNear,
  addUser,
  aliasFor,
  call,
  closeMealRigs,
  data,
  errorOf,
  makeMealRig,
  mealRefOf,
  nextId,
  setGender,
  setIntent,
  setTableAck,
  signIn,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

function baseSchoolId(rig: MealRig): string {
  const row = rig.h.sqlite.prepare('SELECT id FROM schools ORDER BY rowid LIMIT 1').get() as
    { id: string } | undefined;
  if (row === undefined) throw new Error('seedBase created no school');
  return row.id;
}

function addSchool(rig: MealRig): string {
  const id = nextId();
  rig.h.sqlite
    .prepare('INSERT INTO schools (id, name, email_domain, created_at) VALUES (?, ?, ?, ?)')
    .run(id, '另一所大學', `other-${id}.edu.tw`, NOW);
  return id;
}

function setSchool(h: MealRig['h'], userId: string, schoolId: string, verified: boolean): void {
  h.sqlite
    .prepare('UPDATE profiles SET school_id = ?, school_verified_at = ? WHERE user_id = ?')
    .run(schoolId, verified ? NOW : null, userId);
}

type SchoolMode = 'none' | 'same' | 'different' | 'viewer-unverified' | 'host-unverified';

interface TableOptions {
  gender?: 'female' | 'male' | 'other' | null;
  schools?: SchoolMode;
  womenOnly?: boolean;
  sameSchoolOnly?: boolean;
  capacity?: number;
  extraJoined?: number;
  meetAt?: number;
  meet?: { lat: number; lng: number };
  state?: 'choosing' | 'cancelled';
  approvalRequired?: boolean;
  ack?: boolean;
  block?:
    'viewer-blocks-host' | 'host-blocks-viewer' | 'viewer-blocks-member' | 'member-blocks-viewer';
}

interface TableWorld {
  rig: MealRig;
  viewerId: string;
  viewerCookie: string;
  hostId: string;
  hostCookie: string;
  memberId: string | null;
  mealId: string;
}

async function setupTable(opts: TableOptions = {}): Promise<TableWorld> {
  const rig = makeMealRig();
  const viewerId = addUser(rig.h, { displayName: '想加入的人' });
  const hostId = addUser(rig.h, { displayName: '主揪本名' });
  const memberId = addUser(rig.h, { displayName: '成員本名' });

  if (opts.gender !== undefined && opts.gender !== null) {
    setGender(rig.h, viewerId, opts.gender);
  }
  const base = baseSchoolId(rig);
  const different = addSchool(rig);
  switch (opts.schools ?? 'none') {
    case 'same':
      setSchool(rig.h, viewerId, base, true);
      setSchool(rig.h, hostId, base, true);
      break;
    case 'different':
      setSchool(rig.h, viewerId, different, true);
      setSchool(rig.h, hostId, base, true);
      break;
    case 'viewer-unverified':
      setSchool(rig.h, viewerId, base, false);
      setSchool(rig.h, hostId, base, true);
      break;
    case 'host-unverified':
      setSchool(rig.h, viewerId, base, true);
      setSchool(rig.h, hostId, base, false);
      break;
    default:
      break;
  }

  const meetAt = opts.meetAt ?? NOW + 60 * 60_000;
  const mealId = addMealRow(rig.h, {
    hostUserId: hostId,
    meetAt,
    openToNearby: true,
    womenOnly: opts.womenOnly === true,
    sameSchoolOnly: opts.sameSchoolOnly === true,
    approvalRequired: opts.approvalRequired === true,
    capacity: opts.capacity ?? 5,
    state: opts.state === 'cancelled' ? 'cancelled' : 'choosing',
    meet: opts.meet === undefined ? undefined : { lat: opts.meet.lat, lng: opts.meet.lng },
  });
  addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
  const chatKeys = [`u:${hostId}`];
  const extraJoined = opts.extraJoined ?? 0;
  let joinedMemberId: string | null = null;
  for (let index = 0; index < extraJoined; index += 1) {
    const id = index === 0 ? memberId : addUser(rig.h);
    addMealMemberRow(rig.h, mealId, { userId: id });
    chatKeys.push(`u:${id}`);
    joinedMemberId ??= id;
  }
  addMealChat(rig.h, mealId, chatKeys);
  setTableAck(rig.h, viewerId, opts.ack === false ? null : NOW);

  if (opts.block !== undefined) {
    const target =
      opts.block === 'viewer-blocks-member' || opts.block === 'member-blocks-viewer'
        ? (joinedMemberId ?? hostId)
        : hostId;
    const viewerBlocks =
      opts.block === 'viewer-blocks-host' || opts.block === 'viewer-blocks-member';
    if (viewerBlocks) addBlock(rig.h, viewerId, target);
    else addBlock(rig.h, target, viewerId);
  }

  return {
    rig,
    viewerId,
    viewerCookie: await signIn(rig, viewerId),
    hostId,
    hostCookie: await signIn(rig, hostId),
    memberId: joinedMemberId,
    mealId,
  };
}

interface MatrixCase {
  label: string;
  options: TableOptions;
  joinable: boolean;
  /** `null` = table is invisible (404). */
  table:
    { ok: true } | { ok: false; reason: 'full' | 'women_only' | 'same_school' | 'state' } | null;
  request: 'joined' | 'ineligible' | 'full' | 'not_found';
}

const MATRIX: readonly MatrixCase[] = [
  {
    label: 'an eligible default table',
    options: {},
    joinable: true,
    table: { ok: true },
    request: 'joined',
  },
  {
    label: 'women-only accepts a female viewer',
    options: { womenOnly: true, gender: 'female' },
    joinable: true,
    table: { ok: true },
    request: 'joined',
  },
  {
    label: 'women-only rejects a male viewer',
    options: { womenOnly: true, gender: 'male' },
    joinable: false,
    table: { ok: false, reason: 'women_only' },
    request: 'ineligible',
  },
  {
    label: 'women-only rejects an other-gender viewer',
    options: { womenOnly: true, gender: 'other' },
    joinable: false,
    table: { ok: false, reason: 'women_only' },
    request: 'ineligible',
  },
  {
    label: 'women-only rejects an unset-gender viewer',
    options: { womenOnly: true },
    joinable: false,
    table: { ok: false, reason: 'women_only' },
    request: 'ineligible',
  },
  {
    label: 'same-school accepts two verified viewers at the same school',
    options: { sameSchoolOnly: true, schools: 'same' },
    joinable: true,
    table: { ok: true },
    request: 'joined',
  },
  {
    label: 'same-school rejects a different verified school',
    options: { sameSchoolOnly: true, schools: 'different' },
    joinable: false,
    table: { ok: false, reason: 'same_school' },
    request: 'ineligible',
  },
  {
    label: 'same-school rejects an unverified viewer',
    options: { sameSchoolOnly: true, schools: 'viewer-unverified' },
    joinable: false,
    table: { ok: false, reason: 'same_school' },
    request: 'ineligible',
  },
  {
    label: 'same-school rejects an unverified host',
    options: { sameSchoolOnly: true, schools: 'host-unverified' },
    joinable: false,
    table: { ok: false, reason: 'same_school' },
    request: 'ineligible',
  },
  {
    label: 'a full table is not joinable and the host cannot approve another seat',
    options: { capacity: 2, extraJoined: 1 },
    joinable: false,
    table: { ok: false, reason: 'full' },
    request: 'full',
  },
  {
    label: 'viewer blocks the host: the table is hidden',
    options: { block: 'viewer-blocks-host' },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'the host blocks the viewer: the table is hidden',
    options: { block: 'host-blocks-viewer' },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'viewer blocks a non-host member: the table is hidden',
    options: { block: 'viewer-blocks-member', extraJoined: 1 },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'a non-host member blocks the viewer: the table is hidden',
    options: { block: 'member-blocks-viewer', extraJoined: 1 },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'a cancelled table reports the state reason',
    options: { state: 'cancelled' },
    joinable: false,
    table: { ok: false, reason: 'state' },
    request: 'ineligible',
  },
  {
    label: 'a meet time beyond 24 h hides the table',
    options: { meetAt: NOW + 24 * 60 * 60_000 + 1 },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'a past meet time hides the table',
    options: { meetAt: NOW - 1 },
    joinable: false,
    table: null,
    request: 'not_found',
  },
  {
    label: 'a meet point 1,499 m away is joinable',
    options: { meet: destination(GATE, 0, 1_499) },
    joinable: true,
    table: { ok: true },
    request: 'joined',
  },
  {
    label: 'a meet point 1,501 m away is not joinable but stays visible',
    options: { meet: destination(GATE, 0, 1_501) },
    joinable: false,
    table: { ok: true },
    request: 'joined',
  },
  {
    label: 'full is checked before women-only',
    options: { womenOnly: true, gender: 'male', capacity: 2, extraJoined: 1 },
    joinable: false,
    table: { ok: false, reason: 'full' },
    request: 'full',
  },
  {
    label: 'state is checked before full',
    options: { state: 'cancelled', capacity: 2, extraJoined: 1 },
    joinable: false,
    table: { ok: false, reason: 'state' },
    request: 'ineligible',
  },
];

describe('meals.table / joinable eligibility (§8.7, §8.9)', () => {
  it.each(MATRIX)('$label', async (row) => {
    const world = await setupTable(row.options);
    const { rig } = world;

    const joinable = data<MealJoinableOutput>(
      await call(rig, world.viewerCookie, 'meals.joinable', {
        lat: GATE.lat,
        lng: GATE.lng,
      }),
    );
    expect(joinable.tables.some((table) => table.id === world.mealId)).toBe(row.joinable);

    const tableResponse = await call(rig, world.viewerCookie, 'meals.table', {
      id: world.mealId,
    });
    if (row.table === null) {
      expect(tableResponse.statusCode).toBe(404);
      expect(errorOf(tableResponse)).toEqual({
        httpStatus: 404,
        code: 'NOT_FOUND',
        message: MEAL_ERRORS.MEAL_NOT_FOUND,
      });
      const stranger = await call(rig, world.viewerCookie, 'meals.table', {
        id: nextId(),
      });
      expect(errorOf(tableResponse)).toEqual(errorOf(stranger));
    } else {
      const table = data<MealTableOutput>(tableResponse);
      expect(table.eligibility).toEqual(row.table);
    }

    const request = await call(rig, world.viewerCookie, 'meals.requestJoin', {
      id: world.mealId,
    });
    switch (row.request) {
      case 'joined': {
        expect(request.statusCode).toBe(200);
        expect(data<MealRequestJoinOutput>(request).status).toBe('joined');
        break;
      }
      case 'ineligible': {
        expect(request.statusCode).toBe(403);
        expect(errorOf(request)).toEqual({
          httpStatus: 403,
          code: 'FORBIDDEN',
          message: MEAL_ERRORS.MEAL_INELIGIBLE,
        });
        break;
      }
      case 'full': {
        expect(request.statusCode).toBe(409);
        expect(errorOf(request)).toEqual({
          httpStatus: 409,
          code: 'CONFLICT',
          message: MEAL_ERRORS.MEAL_FULL,
        });
        break;
      }
      case 'not_found': {
        expect(request.statusCode).toBe(404);
        expect(errorOf(request)).toEqual({
          httpStatus: 404,
          code: 'NOT_FOUND',
          message: MEAL_ERRORS.MEAL_NOT_FOUND,
        });
        break;
      }
    }
  });
});

describe('table privacy (§8.9)', () => {
  it('shows strangers the host alias and anonymous seats, friends the display name', async () => {
    const world = await setupTable({ extraJoined: 1 });
    const { rig } = world;
    const aliasName = aliasFor(world.hostId, taipeiDay(NOW));

    const table = data<MealTableOutput>(
      await call(rig, world.viewerCookie, 'meals.table', { id: world.mealId }),
    );
    expect(table.host.name).toBe(aliasName);
    expect(table.host.isFriend).toBe(false);

    const serialized = JSON.stringify(table);
    for (const hidden of [world.hostId, world.memberId ?? '', '主揪本名', '成員本名']) {
      if (hidden === '') continue;
      expect(serialized).not.toContain(hidden);
    }
    for (const seat of table.seats) {
      expect(Object.keys(seat).sort()).toEqual(['colour', 'species']);
    }
    expect(table.seats).toHaveLength(2);

    const joinable = data<MealJoinableOutput>(
      await call(rig, world.viewerCookie, 'meals.joinable', {
        lat: GATE.lat,
        lng: GATE.lng,
      }),
    );
    const summary = joinable.tables.find((row) => row.id === world.mealId);
    expect(summary?.host.name).toBe(aliasName);
    expect(JSON.stringify(joinable)).not.toContain('主揪本名');
    expect(JSON.stringify(joinable)).not.toContain(world.hostId);

    addFriend(rig.h, world.viewerId, world.hostId);
    const asFriend = data<MealTableOutput>(
      await call(rig, world.viewerCookie, 'meals.table', { id: world.mealId }),
    );
    expect(asFriend.host.name).toBe('主揪本名');
    expect(asFriend.host.isFriend).toBe(true);
  });
});

describe('meals.joinable place and seats (§8.7)', () => {
  async function joinableSummary(world: TableWorld): Promise<MealTableSummary> {
    const joinable = data<MealJoinableOutput>(
      await call(world.rig, world.viewerCookie, 'meals.joinable', {
        lat: GATE.lat,
        lng: GATE.lng,
      }),
    );
    const summary = joinable.tables.find((row) => row.id === world.mealId);
    if (summary === undefined) throw new Error('expected the open table in joinable');
    return summary;
  }

  function setMemberCreature(world: TableWorld): void {
    if (world.memberId === null) throw new Error('expected a member');
    world.rig.h.sqlite
      .prepare(
        "UPDATE profiles SET species = 'bun', colour = 'matcha', hat = 'ramen', acc = 'chopsticks' WHERE user_id = ?",
      )
      .run(world.memberId);
  }

  function expectAnonymousSeats(summary: MealTableSummary, world: TableWorld): void {
    expect(typeof summary.title).toBe('string');
    expect(summary.title.length).toBeGreaterThan(0);
    expect(summary.seats).toHaveLength(2);
    const seats = [...(summary.seats ?? [])].sort((a, b) =>
      `${a.species}/${a.colour}`.localeCompare(`${b.species}/${b.colour}`),
    );
    expect(seats).toEqual([
      { species: 'bun', colour: 'matcha', hat: 'ramen', acc: 'chopsticks' },
      { species: 'pig', colour: 'orig', hat: null, acc: null },
    ]);
    for (const seat of seats) {
      expect(Object.keys(seat).sort()).toEqual(['acc', 'colour', 'hat', 'species']);
    }
    const serialized = JSON.stringify(summary);
    for (const hidden of [
      world.hostId,
      world.memberId ?? '',
      world.viewerId,
      '主揪本名',
      '成員本名',
      '想加入的人',
    ]) {
      if (hidden === '') continue;
      expect(serialized).not.toContain(hidden);
    }
  }

  it('returns placeId and anonymous seats for a fixed-place open table', async () => {
    const world = await setupTable({ extraJoined: 1 });
    const { rig } = world;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 120, category: 'ramen' });
    rig.h.sqlite
      .prepare("UPDATE meals SET mode = 'fixed', place_id = ? WHERE id = ?")
      .run(placeId, world.mealId);
    setMemberCreature(world);

    const summary = await joinableSummary(world);
    expect(summary.placeId).toBe(placeId);
    expect(summary.candidatePlaceIds).toEqual([]);
    expect(summary.cuisines).toEqual(['ramen']);
    expectAnonymousSeats(summary, world);
  });

  it('returns candidatePlaceIds in position order and anonymous seats for a swipe open table', async () => {
    const world = await setupTable({ extraJoined: 1 });
    const { rig } = world;
    const firstPlaceId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 120, category: 'ramen' });
    const secondPlaceId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 240, category: 'curry' });
    rig.h.sqlite
      .prepare("UPDATE meals SET mode = 'swipe', place_id = NULL WHERE id = ?")
      .run(world.mealId);
    const insertOption = rig.h.sqlite.prepare(
      `INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
    );
    // Insert out of position order so the assertion proves ORDER BY position.
    insertOption.run(world.mealId, secondPlaceId, 1, `u:${world.hostId}`, NOW);
    insertOption.run(world.mealId, firstPlaceId, 0, `u:${world.hostId}`, NOW);
    setMemberCreature(world);

    const summary = await joinableSummary(world);
    expect(summary.placeId).toBeNull();
    expect(summary.candidatePlaceIds).toEqual([firstPlaceId, secondPlaceId]);
    expect(summary.cuisines).toEqual(['ramen', 'curry']);
    expectAnonymousSeats(summary, world);
  });

  it('puts the decided place cuisine first and deduplicates candidate cuisines', async () => {
    const world = await setupTable({ extraJoined: 1 });
    const { rig } = world;
    const ramenPlaceId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 120, category: 'ramen' });
    const curryPlaceId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 240, category: 'curry' });
    const secondRamenPlaceId = addPlaceNear(rig.h, GATE, {
      dxM: 0,
      dyM: 360,
      category: 'ramen',
    });
    rig.h.sqlite
      .prepare("UPDATE meals SET mode = 'swipe', place_id = ? WHERE id = ?")
      .run(curryPlaceId, world.mealId);
    const insertOption = rig.h.sqlite.prepare(
      `INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
    );
    insertOption.run(world.mealId, ramenPlaceId, 0, `u:${world.hostId}`, NOW);
    insertOption.run(world.mealId, curryPlaceId, 1, `u:${world.hostId}`, NOW);
    insertOption.run(world.mealId, secondRamenPlaceId, 2, `u:${world.hostId}`, NOW);

    const summary = await joinableSummary(world);
    expect(summary.cuisines).toEqual(['curry', 'ramen']);
  });

  it('returns no cuisines for an open table without any place', async () => {
    const world = await setupTable({ extraJoined: 1 });
    const summary = await joinableSummary(world);
    expect(summary.cuisines).toEqual([]);
  });
});

async function ackViewer(world: TableWorld): Promise<void> {
  const response = await call(world.rig, world.viewerCookie, 'meals.ackTableRules', {});
  expect(response.statusCode).toBe(200);
  expect(data<{ ackAt: number }>(response).ackAt).toBe(NOW);
}

describe('meals.requestJoin / approveJoin (§8.9)', () => {
  it('requires the ack, then requests, lets the host approve and exposes names', async () => {
    const world = await setupTable({
      approvalRequired: true,
      ack: false,
      extraJoined: 1,
    });
    const { rig } = world;
    const memberId = world.memberId;
    if (memberId === null) throw new Error('expected a member');

    const noAck = await call(rig, world.viewerCookie, 'meals.requestJoin', {
      id: world.mealId,
    });
    expect(noAck.statusCode).toBe(412);
    expect(errorOf(noAck)).toEqual({
      httpStatus: 412,
      code: 'PRECONDITION_FAILED',
      message: MEAL_ERRORS.MEAL_RULES_ACK,
    });

    await ackViewer(world);
    const stored = rig.h.sqlite
      .prepare('SELECT table_rules_ack_at FROM profiles WHERE user_id = ?')
      .get(world.viewerId) as { table_rules_ack_at: number | null } | undefined;
    expect(stored?.table_rules_ack_at).toBe(NOW);

    const requested = data<MealRequestJoinOutput>(
      await call(rig, world.viewerCookie, 'meals.requestJoin', { id: world.mealId }),
    );
    expect(requested).toEqual({ status: 'requested' });
    const again = data<MealRequestJoinOutput>(
      await call(rig, world.viewerCookie, 'meals.requestJoin', { id: world.mealId }),
    );
    expect(again).toEqual({ status: 'requested' });
    const requestRows = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .all(world.mealId, `u:${world.viewerId}`) as Array<{ status: string }>;
    expect(requestRows).toHaveLength(1);
    expect(requestRows[0]?.status).toBe('requested');

    const hostView = data<MealView>(
      await call(rig, world.hostCookie, 'meals.get', { id: world.mealId }),
    );
    expect(hostView.requests).toHaveLength(1);
    const request = hostView.requests[0];
    expect(request?.ref).toBe(mealRefOf(world.mealId, `u:${world.viewerId}`));
    expect(request?.alias).toBe(aliasFor(world.viewerId, taipeiDay(NOW)));
    const serialized = JSON.stringify(hostView.requests);
    expect(serialized).not.toContain(world.viewerId);
    expect(serialized).not.toContain('想加入的人');

    const memberView = data<MealView>(
      await call(rig, await signIn(rig, memberId), 'meals.get', { id: world.mealId }),
    );
    expect(memberView.requests).toEqual([]);

    const badRef = await call(rig, world.hostCookie, 'meals.approveJoin', {
      id: world.mealId,
      ref: mealRefOf(world.mealId, `u:${nextId()}`),
      approve: true,
    });
    expect(badRef.statusCode).toBe(404);
    expect(errorOf(badRef).code).toBe('NOT_FOUND');

    const approved = data<{ status: string }>(
      await call(rig, world.hostCookie, 'meals.approveJoin', {
        id: world.mealId,
        ref: request?.ref ?? '',
        approve: true,
      }),
    );
    expect(approved).toEqual({ status: 'joined' });

    const joined = data<MealView>(
      await call(rig, world.viewerCookie, 'meals.get', { id: world.mealId }),
    );
    expect(joined.me.role).toBe('member');
    const names = joined.members.map((member) => member.name);
    expect(names).toContain('主揪本名');
    expect(names).toContain('成員本名');
  });

  it('declines and refuses the declined requester’s retry', async () => {
    const world = await setupTable({ approvalRequired: true, ack: true });
    const { rig } = world;
    await call(rig, world.viewerCookie, 'meals.requestJoin', { id: world.mealId });
    const hostView = data<MealView>(
      await call(rig, world.hostCookie, 'meals.get', { id: world.mealId }),
    );
    const ref = hostView.requests[0]?.ref ?? '';

    const declined = data<{ status: string }>(
      await call(rig, world.hostCookie, 'meals.approveJoin', {
        id: world.mealId,
        ref,
        approve: false,
      }),
    );
    expect(declined).toEqual({ status: 'declined' });

    const retry = await call(rig, world.viewerCookie, 'meals.requestJoin', {
      id: world.mealId,
    });
    expect(retry.statusCode).toBe(409);
    expect(errorOf(retry)).toEqual({
      httpStatus: 409,
      code: 'CONFLICT',
      message: MEAL_ERRORS.MEAL_REQUEST_DECLINED,
    });
  });

  it('refuses an approval when the meal filled up after the request', async () => {
    const world = await setupTable({
      approvalRequired: true,
      ack: true,
      capacity: 3,
    });
    const { rig } = world;
    await call(rig, world.viewerCookie, 'meals.requestJoin', { id: world.mealId });
    const hostView = data<MealView>(
      await call(rig, world.hostCookie, 'meals.get', { id: world.mealId }),
    );
    const ref = hostView.requests[0]?.ref ?? '';
    addMealMemberRow(rig.h, world.mealId, { userId: addUser(rig.h) });
    addMealMemberRow(rig.h, world.mealId, { userId: addUser(rig.h) });

    const response = await call(rig, world.hostCookie, 'meals.approveJoin', {
      id: world.mealId,
      ref,
      approve: true,
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response)).toEqual({
      httpStatus: 409,
      code: 'CONFLICT',
      message: MEAL_ERRORS.MEAL_FULL,
    });
  });

  it('joins directly when approval is not required', async () => {
    const world = await setupTable({ approvalRequired: false, ack: true });
    const response = await call(world.rig, world.viewerCookie, 'meals.requestJoin', {
      id: world.mealId,
    });
    expect(response.statusCode).toBe(200);
    expect(data<MealRequestJoinOutput>(response)).toEqual({ status: 'joined' });
    const member = world.rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(world.mealId, `u:${world.viewerId}`) as { status: string } | undefined;
    expect(member?.status).toBe('joined');
  });

  it('answers MEAL_ALREADY_MEMBER for an existing member', async () => {
    const world = await setupTable({ ack: true });
    const hostMember = await call(world.rig, world.hostCookie, 'meals.requestJoin', {
      id: world.mealId,
    });
    expect(hostMember.statusCode).toBe(409);
    expect(errorOf(hostMember)).toEqual({
      httpStatus: 409,
      code: 'CONFLICT',
      message: MEAL_ERRORS.MEAL_ALREADY_MEMBER,
    });
  });
});

describe('meals.joinable friendIntents (§8.7)', () => {
  it('lists a friend’s active intent but not a stranger’s or a blocked friend’s', async () => {
    const rig = makeMealRig();
    const viewerId = addUser(rig.h);
    const friendId = addUser(rig.h, { displayName: '好友' });
    const strangerId = addUser(rig.h, { displayName: '陌生人' });
    const blockedFriendId = addUser(rig.h, { displayName: '封鎖好友' });
    addFriend(rig.h, viewerId, friendId);
    addFriend(rig.h, viewerId, blockedFriendId);
    addBlock(rig.h, viewerId, blockedFriendId);
    for (const id of [friendId, strangerId, blockedFriendId]) {
      setIntent(rig.h, id, { untilAt: NOW + 2 * 60 * 60_000 });
    }
    const viewerCookie = await signIn(rig, viewerId);

    const joinable = data<MealJoinableOutput>(
      await call(rig, viewerCookie, 'meals.joinable', { lat: GATE.lat, lng: GATE.lng }),
    );
    const intentIds = joinable.friendIntents.map((intent) => intent.userId);
    expect(intentIds).toContain(friendId);
    expect(intentIds).not.toContain(strangerId);
    expect(intentIds).not.toContain(blockedFriendId);
  });
});
