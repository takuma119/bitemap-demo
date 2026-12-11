/**
 * WP4.2 §8.9 authorisation matrix: who may call each meal procedure. Every
 * non-member sees exactly the same NOT_FOUND as a random meal id, joined
 * non-hosts see MEAL_HOST_ONLY on host-only procedures and a guest is a guest
 * only while anonymous (`u:` wins over `g:`). Allowed callers are only checked
 * for "not 401/403/404"; behaviour is the other test files' job.
 */
import { MEAL_ERRORS, type MealDeckOutput, type MealView } from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addFriend,
  addGuest,
  addInviteRow,
  addMealChat,
  addMealMemberRow,
  addMealRow,
  addUser,
  call,
  closeMealRigs,
  data,
  errorOf,
  expectTrpcError,
  makeMealRig,
  mealRefOf,
  mutateRaw,
  nextId,
  queryRaw,
  seedDeckPlaces,
  seedMealCandidates,
  signIn,
  spyPublishes,
  withCookies,
  type MealRig,
  type PublisherSpy,
} from './meals-rig.fixture';

const spies: PublisherSpy[] = [];

function spyEvents(): PublisherSpy {
  const spy = spyPublishes();
  spies.push(spy);
  return spy;
}

afterEach(async () => {
  for (const spy of spies.splice(0)) spy.restore();
  await closeMealRigs();
});

type Caller =
  | 'anonymous'
  | 'stranger'
  | 'invitee'
  | 'requester'
  | 'left'
  | 'guestOther'
  | 'member'
  | 'guestThis'
  | 'host';

const CALLER_ORDER: readonly Caller[] = [
  'anonymous',
  'stranger',
  'invitee',
  'requester',
  'left',
  'guestOther',
  'member',
  'guestThis',
  'host',
];

const NON_MEMBER_USERS: readonly Caller[] = ['stranger', 'invitee', 'requester', 'left'];

type ProcedureKind = 'member' | 'host' | 'joined';

interface Procedure {
  path: string;
  kind: ProcedureKind;
}

/** The §8.9 visibility classes for the procedures that take one meal id. */
const PROCEDURES: readonly Procedure[] = [
  { path: 'meals.get', kind: 'member' },
  { path: 'meals.deck', kind: 'member' },
  { path: 'meals.swipe', kind: 'member' },
  { path: 'meals.leave', kind: 'member' },
  { path: 'meals.setEta', kind: 'member' },
  { path: 'meals.claimArrival', kind: 'member' },
  { path: 'meals.update', kind: 'host' },
  { path: 'meals.redeal', kind: 'host' },
  { path: 'meals.decideNow', kind: 'host' },
  { path: 'meals.cancel', kind: 'host' },
  { path: 'meals.approveJoin', kind: 'host' },
  { path: 'meals.invite', kind: 'joined' },
  { path: 'meals.createInviteLink', kind: 'joined' },
];

interface CallerContext {
  cookie: string | null;
  mealId: string;
}

interface World {
  rig: MealRig;
  places: string[];
  targetMealId: string;
  targetGuestCookie: string;
  hostApproveRef: string;
  hostInviteTarget: string;
  memberInviteTarget: string;
  callers: Record<Caller, CallerContext>;
}

/** Inserts a meal, its host and (optionally) more members, candidates and chat. */
function addFixtureMeal(
  rig: MealRig,
  hostId: string,
  places: readonly string[],
  memberIds: readonly string[] = [],
): string {
  const mealId = addMealRow(rig.h, {
    hostUserId: hostId,
    meetAt: NOW + 60 * 60_000,
    openToNearby: true,
    approvalRequired: true,
  });
  const keys = [`u:${hostId}`];
  addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
  for (const memberId of memberIds) {
    addMealMemberRow(rig.h, mealId, { userId: memberId });
    keys.push(`u:${memberId}`);
  }
  seedMealCandidates(rig.h, mealId, places);
  addMealChat(rig.h, mealId, keys);
  return mealId;
}

async function makeWorld(): Promise<World> {
  const rig = makeMealRig();
  const places = seedDeckPlaces(rig.h, GATE, 6);

  const targetHost = addUser(rig.h, { displayName: '目標主揪' });
  const targetMealId = addFixtureMeal(rig, targetHost, places);

  const strangerId = addUser(rig.h);
  const strangerCookie = await signIn(rig, strangerId);

  const inviteeId = addUser(rig.h);
  addMealMemberRow(rig.h, targetMealId, { userId: inviteeId, status: 'invited' });
  addInviteRow(rig.h, { mealId: targetMealId, fromUserId: targetHost, toUserId: inviteeId });
  const inviteeCookie = await signIn(rig, inviteeId);

  const requesterId = addUser(rig.h);
  addMealMemberRow(rig.h, targetMealId, { userId: requesterId, status: 'requested' });
  const requesterCookie = await signIn(rig, requesterId);

  const leftId = addUser(rig.h);
  addMealMemberRow(rig.h, targetMealId, { userId: leftId, status: 'left' });
  const leftCookie = await signIn(rig, leftId);

  const targetGuest = addGuest(rig.h, targetMealId);

  const otherHost = addUser(rig.h);
  const otherMealId = addFixtureMeal(rig, otherHost, places);
  const otherGuest = addGuest(rig.h, otherMealId);

  const memberHost = addUser(rig.h);
  const memberId = addUser(rig.h);
  const memberMealId = addFixtureMeal(rig, memberHost, places, [memberId]);
  const memberCookie = await signIn(rig, memberId);
  const memberInviteTarget = addUser(rig.h);
  addFriend(rig.h, memberId, memberInviteTarget);

  const hostId = addUser(rig.h);
  const pendingRequesterId = addUser(rig.h);
  const hostMealId = addFixtureMeal(rig, hostId, places);
  addMealMemberRow(rig.h, hostMealId, {
    userId: pendingRequesterId,
    status: 'requested',
  });
  const hostCookie = await signIn(rig, hostId);
  const hostInviteTarget = addUser(rig.h);
  addFriend(rig.h, hostId, hostInviteTarget);

  const guestHost = addUser(rig.h);
  const guestMealId = addFixtureMeal(rig, guestHost, places);
  const thisGuest = addGuest(rig.h, guestMealId);
  const guestChat = rig.h.sqlite
    .prepare('SELECT id FROM conversations WHERE meal_id = ?')
    .get(guestMealId) as { id: string } | undefined;
  if (guestChat !== undefined) {
    rig.h.sqlite
      .prepare(
        `INSERT INTO conversation_members
           (conversation_id, member_key, last_read_message_id, muted, joined_at, left_at, created_at)
         VALUES (?, ?, NULL, 0, ?, NULL, ?)`,
      )
      .run(guestChat.id, thisGuest.memberKey, NOW, NOW);
  }

  return {
    rig,
    places,
    targetMealId,
    targetGuestCookie: targetGuest.cookie,
    hostApproveRef: mealRefOf(hostMealId, `u:${pendingRequesterId}`),
    hostInviteTarget,
    memberInviteTarget,
    callers: {
      anonymous: { cookie: null, mealId: targetMealId },
      stranger: { cookie: strangerCookie, mealId: targetMealId },
      invitee: { cookie: inviteeCookie, mealId: targetMealId },
      requester: { cookie: requesterCookie, mealId: targetMealId },
      left: { cookie: leftCookie, mealId: targetMealId },
      guestOther: { cookie: otherGuest.cookie, mealId: targetMealId },
      member: { cookie: memberCookie, mealId: memberMealId },
      guestThis: { cookie: thisGuest.cookie, mealId: guestMealId },
      host: { cookie: hostCookie, mealId: hostMealId },
    },
  };
}

function inputFor(world: World, procedure: Procedure, caller: Caller, mealId: string): unknown {
  switch (procedure.path) {
    case 'meals.get':
    case 'meals.deck':
    case 'meals.leave':
    case 'meals.claimArrival':
    case 'meals.redeal':
    case 'meals.decideNow':
    case 'meals.cancel':
    case 'meals.createInviteLink':
      return { id: mealId };
    case 'meals.swipe':
      return { id: mealId, placeId: world.places[0], liked: true };
    case 'meals.setEta':
      return { id: mealId, minutes: 10 };
    case 'meals.update':
      return { id: mealId, title: '新的標題' };
    case 'meals.approveJoin':
      return { id: mealId, ref: world.hostApproveRef, approve: true };
    case 'meals.invite':
      return {
        id: mealId,
        userIds: [caller === 'host' ? world.hostInviteTarget : world.memberInviteTarget],
      };
    default:
      throw new Error(`unhandled procedure ${procedure.path}`);
  }
}

function invoke(
  world: World,
  procedure: Procedure,
  caller: Caller,
  mealId: string,
): Promise<LightMyRequestResponse> {
  const context = world.callers[caller];
  return call(
    world.rig,
    context.cookie,
    procedure.path,
    inputFor(world, procedure, caller, mealId),
  );
}

async function expectMealNotFound(
  world: World,
  procedure: Procedure,
  caller: Caller,
): Promise<void> {
  const context = world.callers[caller];
  const response = await invoke(world, procedure, caller, context.mealId);
  expect(response.statusCode).toBe(404);
  expect(errorOf(response)).toEqual({
    httpStatus: 404,
    code: 'NOT_FOUND',
    message: MEAL_ERRORS.MEAL_NOT_FOUND,
  });
  const random = await invoke(world, procedure, caller, nextId());
  expect(random.statusCode).toBe(404);
  expect(errorOf(random)).toEqual(errorOf(response));
}

function expectUnauthorized(response: LightMyRequestResponse): void {
  expect(response.statusCode).toBe(401);
  expect(errorOf(response).code).toBe('UNAUTHORIZED');
}

describe('meals authorisation matrix (§8.9)', () => {
  it.each(PROCEDURES)('$path answers each caller as §8.9 says', async (procedure) => {
    const world = await makeWorld();

    for (const caller of CALLER_ORDER) {
      const context = world.callers[caller];
      if (caller === 'anonymous') {
        expectUnauthorized(await invoke(world, procedure, caller, context.mealId));
        continue;
      }
      if (caller === 'guestOther') {
        if (procedure.kind === 'member') {
          await expectMealNotFound(world, procedure, caller);
        } else {
          expectUnauthorized(await invoke(world, procedure, caller, context.mealId));
        }
        continue;
      }
      if (NON_MEMBER_USERS.includes(caller)) {
        await expectMealNotFound(world, procedure, caller);
        continue;
      }
      if (caller === 'guestThis' && procedure.kind !== 'member') {
        expectUnauthorized(await invoke(world, procedure, caller, context.mealId));
        continue;
      }

      const response = await invoke(world, procedure, caller, context.mealId);
      if (caller === 'member' && procedure.kind === 'host') {
        expect(response.statusCode).toBe(403);
        expectTrpcError(response, 'FORBIDDEN', MEAL_ERRORS.MEAL_HOST_ONLY);
        continue;
      }
      expect([401, 403, 404]).not.toContain(response.statusCode);
    }
  });

  it('answers a guest 401 on every user procedure', async () => {
    const world = await makeWorld();
    const guestCookie = world.callers.guestThis.cookie;
    expect(guestCookie).not.toBeNull();

    // The cookie is a real guest: its own meal's get is served, not 401.
    const ownMeal = await call(world.rig, guestCookie, 'meals.get', {
      id: world.callers.guestThis.mealId,
    });
    expect(ownMeal.statusCode).toBe(200);

    const calls: Array<{ path: string; query: boolean; input: unknown }> = [
      {
        path: 'meals.create',
        query: false,
        input: {
          meetAt: NOW + 60 * 60_000,
          meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
          mode: 'swipe',
          foodKeys: [],
          inviteUserIds: [],
          openToNearby: false,
          approvalRequired: false,
          womenOnly: false,
          sameSchoolOnly: false,
          capacity: 5,
        },
      },
      { path: 'meals.listMine', query: true, input: {} },
      { path: 'meals.joinable', query: true, input: { lat: GATE.lat, lng: GATE.lng } },
      { path: 'meals.table', query: true, input: { id: world.targetMealId } },
      { path: 'meals.invitesForMe', query: true, input: {} },
      {
        path: 'meals.respondInvite',
        query: false,
        input: { inviteId: nextId(), action: 'accept' },
      },
      { path: 'meals.requestJoin', query: false, input: { id: world.targetMealId } },
      { path: 'meals.ackTableRules', query: false, input: {} },
    ];

    for (const item of calls) {
      const response = item.query
        ? await queryRaw(world.rig, guestCookie ?? '', item.path, item.input)
        : await mutateRaw(world.rig, guestCookie ?? '', item.path, item.input);
      expectUnauthorized(response);
    }
  });

  it("ignores a signed-in user's guest cookie", async () => {
    const world = await makeWorld();
    const strangerCookie = world.callers.stranger.cookie;
    expect(strangerCookie).not.toBeNull();

    const guestOfTarget = withCookies(strangerCookie, world.targetGuestCookie);
    const response = await call(world.rig, guestOfTarget, 'meals.get', {
      id: world.targetMealId,
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response)).toEqual({
      httpStatus: 404,
      code: 'NOT_FOUND',
      message: MEAL_ERRORS.MEAL_NOT_FOUND,
    });

    const strangerOnly = await call(world.rig, strangerCookie, 'meals.get', {
      id: world.targetMealId,
    });
    expect(errorOf(response)).toEqual(errorOf(strangerOnly));
  });
});

/** The likes a member sent, as (position, liked) pairs. */
type SentSwipes = ReadonlyArray<readonly [position: number, liked: boolean]>;

async function swipeAll(
  rig: MealRig,
  cookie: string,
  mealId: string,
  places: readonly string[],
  swipes: SentSwipes,
): Promise<void> {
  for (const [position, liked] of swipes) {
    const response = await call(rig, cookie, 'meals.swipe', {
      id: mealId,
      placeId: places[position],
      liked,
    });
    expect(response.statusCode).toBe(200);
  }
}

describe('tally rule (§8.9)', () => {
  it('serves the joined members’ likes only after I finish, and after a decision to everyone', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 6);
    const hostId = addUser(rig.h, { displayName: '主揪' });
    const bId = addUser(rig.h, { displayName: '乙' });
    const cId = addUser(rig.h, { displayName: '丙' });
    const dId = addUser(rig.h, { displayName: '丁' });
    const mealId = addMealRow(rig.h, { hostUserId: hostId, meetAt: NOW + 60 * 60_000 });
    addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
    for (const id of [bId, cId, dId]) addMealMemberRow(rig.h, mealId, { userId: id });
    seedMealCandidates(rig.h, mealId, places);
    addMealChat(rig.h, mealId, [`u:${hostId}`, `u:${bId}`, `u:${cId}`, `u:${dId}`]);

    const cookieA = await signIn(rig, hostId);
    const cookieB = await signIn(rig, bId);
    const cookieC = await signIn(rig, cId);
    const cookieD = await signIn(rig, dId);

    const hostSwipes: SentSwipes = [
      [0, true],
      [1, false],
      [2, true],
      [3, false],
      [4, true],
      [5, true],
    ];
    const bSwipes: SentSwipes = [
      [0, true],
      [2, true],
      [4, false],
    ];
    const spy = spyEvents();

    await swipeAll(rig, cookieA, mealId, places, hostSwipes);
    await swipeAll(rig, cookieB, mealId, places, bSwipes);
    await swipeAll(rig, cookieD, mealId, places, [[5, true]]);
    expect((await call(rig, cookieD, 'meals.leave', { id: mealId })).statusCode).toBe(200);

    const viewA = data<MealView>(await call(rig, cookieA, 'meals.get', { id: mealId }));
    expect(viewA.tally).not.toBeNull();

    const expected = places
      .map((placeId, position) => {
        const likes = [...hostSwipes, ...bSwipes].filter(
          ([at, liked]) => at === position && liked,
        ).length;
        return { placeId, position, likes };
      })
      .filter((entry) => entry.likes > 0)
      .sort((left, right) => right.likes - left.likes || left.position - right.position);

    expect(viewA.tally?.map((row) => ({ placeId: row.placeId, likes: row.likes }))).toEqual(
      expected.map((entry) => ({ placeId: entry.placeId, likes: entry.likes })),
    );

    // The leaving member's like is excluded: only joined members count.
    for (const row of viewA.tally ?? []) {
      const position = places.indexOf(row.placeId);
      const likers = [
        ...(hostSwipes.some(([at, liked]) => at === position && liked)
          ? [mealRefOf(mealId, `u:${hostId}`)]
          : []),
        ...(bSwipes.some(([at, liked]) => at === position && liked)
          ? [mealRefOf(mealId, `u:${bId}`)]
          : []),
      ].sort();
      expect(row.likerRefs.slice().sort()).toEqual(likers);
    }

    const viewB = data<MealView>(await call(rig, cookieB, 'meals.get', { id: mealId }));
    const viewC = data<MealView>(await call(rig, cookieC, 'meals.get', { id: mealId }));
    expect(viewB.tally).toEqual(viewA.tally);
    expect(viewC.tally).toEqual(viewA.tally);

    const deckB = data<MealDeckOutput>(await call(rig, cookieB, 'meals.deck', { id: mealId }));
    const sentB = new Map(bSwipes.map(([position, liked]) => [places[position], liked]));
    expect(deckB.mySwipes).toHaveLength(sentB.size);
    for (const swipe of deckB.mySwipes) {
      expect(sentB.get(swipe.placeId)).toBe(swipe.liked);
    }

    const changed = spy.entries
      .map((entry) => entry.event)
      .filter((event) => event.type === 'meal.changed');
    expect(changed.length).toBeGreaterThan(0);
    for (const event of changed) {
      expect(Object.keys(event).sort()).toEqual(['mealId', 'type', 'version']);
      expect(event.mealId).toBe(mealId);
      expect(Number.isInteger(event.version)).toBe(true);
    }

    const decided = data<{ decision: unknown }>(
      await call(rig, cookieA, 'meals.decideNow', { id: mealId }),
    );
    expect(decided.decision).not.toBeNull();

    for (const cookie of [cookieA, cookieB, cookieC]) {
      const view = data<MealView>(await call(rig, cookie, 'meals.get', { id: mealId }));
      expect(view.tally).not.toBeNull();
    }
  });
});

describe('member ref privacy (§8.9)', () => {
  it('shows userId only for me and my friends, and every ref is the HMAC', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 6);
    const hostId = addUser(rig.h, { displayName: '陌生主揪' });
    const viewerId = addUser(rig.h, { displayName: '我' });
    const friendId = addUser(rig.h, { displayName: '朋友' });
    const strangerId = addUser(rig.h, { displayName: '陌生人' });
    addFriend(rig.h, viewerId, friendId);

    const mealId = addMealRow(rig.h, {
      hostUserId: hostId,
      meetAt: NOW + 60 * 60_000,
      openToNearby: true,
    });
    addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
    for (const id of [viewerId, friendId, strangerId]) {
      addMealMemberRow(rig.h, mealId, { userId: id });
    }
    seedMealCandidates(rig.h, mealId, places);
    addMealChat(rig.h, mealId, [
      `u:${hostId}`,
      `u:${viewerId}`,
      `u:${friendId}`,
      `u:${strangerId}`,
    ]);

    const viewerCookie = await signIn(rig, viewerId);
    const view = data<MealView>(await call(rig, viewerCookie, 'meals.get', { id: mealId }));

    const byKey = new Map([
      [mealRefOf(mealId, `u:${hostId}`), hostId],
      [mealRefOf(mealId, `u:${viewerId}`), viewerId],
      [mealRefOf(mealId, `u:${friendId}`), friendId],
      [mealRefOf(mealId, `u:${strangerId}`), strangerId],
    ]);
    expect(view.members).toHaveLength(4);
    for (const member of view.members) {
      const owner = byKey.get(member.ref);
      expect(owner).toBeDefined();
      expect(member.kind).toBe('user');
      const visible = owner === viewerId || owner === friendId;
      expect(member.userId).toBe(visible ? owner : null);
      expect(member.me).toBe(owner === viewerId);
    }

    expect(view.me.ref).toBe(mealRefOf(mealId, `u:${viewerId}`));
    expect(view.me.role).toBe('member');
    expect(view.me.isGuest).toBe(false);
  });
});
