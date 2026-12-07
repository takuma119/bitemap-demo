import { describe, expect, it } from 'vitest';

import { MEAL_EXPIRE_AFTER_MEET_MS } from '../constants';
import { mulberry32, type Rng } from '../ids';
import {
  afterLeave,
  canJoin,
  deadlineDue,
  expiryDue,
  initialMealState,
  joinedCount,
  nextMealState,
  shouldAutoDecide,
  type MealEventType,
  type MealMemberRule,
} from './state';
import type { MealMemberStatus, MealMode, MealState } from './types';

const MEMBER_STATUSES: readonly MealMemberStatus[] = [
  'invited',
  'requested',
  'joined',
  'declined',
  'left',
  'removed',
];

const EVENTS: readonly MealEventType[] = ['decide', 'redeal', 'chengju', 'expire', 'cancel'];

/** L9, transcribed: `null` means the event is illegal. */
const TRANSITIONS: Record<MealState, Record<MealEventType, MealState | null>> = {
  choosing: {
    decide: 'decided',
    redeal: 'choosing',
    chengju: null,
    expire: null,
    cancel: 'cancelled',
  },
  decided: { decide: null, redeal: null, chengju: 'done', expire: 'expired', cancel: 'cancelled' },
  expired: { decide: null, redeal: null, chengju: null, expire: null, cancel: 'cancelled' },
  done: { decide: null, redeal: null, chengju: null, expire: null, cancel: null },
  cancelled: { decide: null, redeal: null, chengju: null, expire: null, cancel: null },
};

function randInt(rng: Rng, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

function member(key: string, overrides: Partial<MealMemberRule> = {}): MealMemberRule {
  return {
    key,
    userId: `u-${key}`,
    role: 'member',
    status: 'joined',
    joinedAt: 0,
    finished: false,
    ...overrides,
  };
}

function randomMember(rng: Rng, index: number): MealMemberRule {
  return {
    key: `k${index}`,
    userId: rng() < 0.8 ? `u${index}` : null,
    role: rng() < 0.3 ? 'host' : 'member',
    status: MEMBER_STATUSES[randInt(rng, MEMBER_STATUSES.length)]!,
    joinedAt: randInt(rng, 5),
    finished: rng() < 0.5,
  };
}

describe('initialMealState', () => {
  it('starts swipe meals choosing and fixed meals decided', () => {
    expect(initialMealState('swipe')).toEqual({ state: 'choosing', decisionKind: null });
    expect(initialMealState('fixed')).toEqual({ state: 'decided', decisionKind: 'fixed' });
  });
});

describe('nextMealState', () => {
  it('implements the full L9 transition table', () => {
    for (const state of Object.keys(TRANSITIONS) as MealState[]) {
      for (const event of EVENTS) {
        expect(nextMealState(state, event)).toBe(TRANSITIONS[state][event]);
      }
    }
  });

  it('stays dead after done or cancelled and reaches done only from decided', () => {
    const rng = mulberry32(0x6c0d_1f2e);
    for (let i = 0; i < 2_000; i += 1) {
      const mode: MealMode = rng() < 0.5 ? 'swipe' : 'fixed';
      let state = initialMealState(mode).state;
      for (let step = 0; step < 8; step += 1) {
        const event = EVENTS[randInt(rng, EVENTS.length)]!;
        const next = nextMealState(state, event);
        if (state === 'done' || state === 'cancelled') {
          expect(next).toBeNull();
        }
        if (next === 'done') expect(state).toBe('decided');
        if (next !== null) state = next;
      }
    }
  });
});

describe('shouldAutoDecide', () => {
  function reference(members: readonly MealMemberRule[]): boolean {
    const joined = members.filter((entry) => entry.status === 'joined');
    return joined.length >= 2 && joined.every((entry) => entry.finished);
  }

  it('matches the reference on 5,000 random member lists', () => {
    const rng = mulberry32(0x1a77_b3c0);
    for (let i = 0; i < 5_000; i += 1) {
      const members = Array.from({ length: randInt(rng, 7) }, (_, index) =>
        randomMember(rng, index),
      );
      expect(shouldAutoDecide(members)).toBe(reference(members));
    }
  });

  it('needs at least two joined members and ignores other statuses', () => {
    expect(shouldAutoDecide([member('a', { finished: true })])).toBe(false);
    expect(
      shouldAutoDecide([member('a', { finished: true }), member('b', { finished: false })]),
    ).toBe(false);
    expect(
      shouldAutoDecide([
        member('a', { finished: true }),
        member('b', { finished: true }),
        member('c', { status: 'invited', finished: false }),
      ]),
    ).toBe(true);
    // Invited members' finished flags do not count towards the two joined.
    expect(
      shouldAutoDecide([
        member('a', { finished: true }),
        member('b', { status: 'invited', finished: true }),
        member('c', { status: 'requested', finished: true }),
      ]),
    ).toBe(false);
  });
});

describe('canJoin', () => {
  it('counts joined members, including guests, but not invited or requested', () => {
    const joinedMany = (count: number, guest = false): MealMemberRule[] =>
      Array.from({ length: count }, (_, index) =>
        member(`k${index}`, {
          userId: guest && index === 0 ? null : `u${index}`,
        }),
      );

    expect(canJoin(joinedMany(4), 5)).toBe(true);
    expect(canJoin(joinedMany(5), 5)).toBe(false);
    expect(canJoin(joinedMany(6), 5)).toBe(false);

    const withPending: MealMemberRule[] = [
      ...joinedMany(4),
      member('invited', { status: 'invited' }),
      member('requested', { status: 'requested' }),
    ];
    expect(canJoin(withPending, 5)).toBe(true);
    expect(canJoin([...joinedMany(5), member('invited', { status: 'invited' })], 5)).toBe(false);

    expect(canJoin(joinedMany(4, true), 5)).toBe(true);
    expect(canJoin(joinedMany(5, true), 5)).toBe(false);

    expect(canJoin([], 1)).toBe(true);
    expect(canJoin(joinedMany(1), 1)).toBe(false);
  });

  it('agrees with joinedCount', () => {
    const rng = mulberry32(0x4b9e_2d61);
    for (let i = 0; i < 1_000; i += 1) {
      const members = Array.from({ length: randInt(rng, 11) }, (_, index) =>
        randomMember(rng, index),
      );
      const capacity = 1 + randInt(rng, 10);
      const joined = members.filter((entry) => entry.status === 'joined').length;
      expect(joinedCount(members)).toBe(joined);
      expect(canJoin(members, capacity)).toBe(joined < capacity);
    }
  });
});

describe('deadlineDue and expiryDue', () => {
  it('turn over exactly at the boundary', () => {
    const meetAt = 1_812_345_678_900;
    expect(deadlineDue(meetAt, meetAt - 1)).toBe(false);
    expect(deadlineDue(meetAt, meetAt)).toBe(true);
    expect(deadlineDue(meetAt, meetAt + 1)).toBe(true);

    const expireAt = meetAt + MEAL_EXPIRE_AFTER_MEET_MS;
    expect(expiryDue(meetAt, expireAt - 1)).toBe(false);
    expect(expiryDue(meetAt, expireAt)).toBe(true);
    expect(expiryDue(meetAt, expireAt + 1)).toBe(true);
  });
});

describe('afterLeave', () => {
  /** L10, transcribed; with nobody to pass the host role to, no role changes. */
  function reference(
    members: readonly MealMemberRule[],
    leavingKey: string,
  ): { members: MealMemberRule[]; newHostKey: string | null; cancel: boolean } {
    const leaver = members.find((entry) => entry.key === leavingKey);
    if (leaver === undefined) throw new Error('leaving member not found');

    const next: MealMemberRule[] = members.map((entry) =>
      entry.key === leavingKey ? { ...entry, status: 'left' } : { ...entry },
    );
    const joined = next.filter((entry) => entry.status === 'joined');
    let cancel = joined.length === 0;
    let newHostKey: string | null = null;
    let result = next;

    if (leaver.role === 'host') {
      const successor = joined
        .filter((entry) => entry.userId !== null)
        .sort((a, b) => a.joinedAt - b.joinedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))[0];
      if (successor === undefined) {
        cancel = true;
      } else {
        newHostKey = successor.key;
        result = next.map((entry) => {
          if (entry.key === successor.key) {
            return { ...entry, role: 'host' };
          }
          if (entry.key === leavingKey) {
            return { ...entry, role: 'member' };
          }
          return entry;
        });
      }
    }
    return { members: result, newHostKey, cancel };
  }

  it('matches the reference on 3,000 random member lists', () => {
    const rng = mulberry32(0x77d3_80ac);
    let hostLeaves = 0;
    for (let i = 0; i < 3_000; i += 1) {
      const count = 1 + randInt(rng, 6);
      const hostIndex = randInt(rng, count);
      const list: MealMemberRule[] = Array.from({ length: count }, (_, index) => ({
        key: `k${index}`,
        userId: index === hostIndex ? `u${index}` : rng() < 0.3 ? null : `u${index}`,
        role: index === hostIndex ? 'host' : 'member',
        status:
          index === hostIndex ? 'joined' : MEMBER_STATUSES[randInt(rng, MEMBER_STATUSES.length)]!,
        joinedAt: randInt(rng, 4),
        finished: rng() < 0.5,
      }));
      const leavingKey = list[randInt(rng, count)]!.key;
      if (list.find((entry) => entry.key === leavingKey)?.role === 'host') hostLeaves += 1;
      expect(afterLeave(list, leavingKey)).toEqual(reference(list, leavingKey));
    }
    expect(hostLeaves).toBeGreaterThan(300);
  });

  it('passes the host role to the earliest joined signed-in member, ties by key', () => {
    const list: MealMemberRule[] = [
      member('host', { role: 'host', userId: 'u-host', joinedAt: 100 }),
      member('m2', { userId: 'u-2', joinedAt: 50 }),
      member('m1', { userId: 'u-1', joinedAt: 50 }),
    ];
    expect(afterLeave(list, 'host')).toEqual(reference(list, 'host'));
    const result = afterLeave(list, 'host');
    expect(result.newHostKey).toBe('m1');
    expect(result.cancel).toBe(false);
    expect(result.members.find((entry) => entry.key === 'm1')?.role).toBe('host');
    expect(result.members.find((entry) => entry.key === 'host')?.role).toBe('member');
    expect(result.members.find((entry) => entry.key === 'host')?.status).toBe('left');
    expect(result.members.find((entry) => entry.key === 'm2')?.role).toBe('member');
  });

  it('cancels when the host leaves but only guests remain', () => {
    const list: MealMemberRule[] = [
      member('host', { role: 'host', userId: 'u-host' }),
      member('guest', { userId: null }),
    ];
    const result = afterLeave(list, 'host');
    expect(result.cancel).toBe(true);
    expect(result.newHostKey).toBeNull();
    expect(result.members.find((entry) => entry.key === 'host')?.status).toBe('left');
  });

  it('cancels when the host leaves with nobody else', () => {
    const result = afterLeave([member('host', { role: 'host' })], 'host');
    expect(result).toEqual({
      members: [member('host', { role: 'host', status: 'left' })],
      newHostKey: null,
      cancel: true,
    });
  });

  it('cancels when the last joined member leaves, keeping the host unchanged', () => {
    const list: MealMemberRule[] = [
      member('host', { role: 'host', status: 'left' }),
      member('m', { joinedAt: 10 }),
    ];
    const result = afterLeave(list, 'm');
    expect(result.cancel).toBe(true);
    expect(result.newHostKey).toBeNull();
    expect(result.members.find((entry) => entry.key === 'm')?.status).toBe('left');
    expect(result.members.find((entry) => entry.key === 'host')?.role).toBe('host');
  });

  it('never cancels for a non-host when another joined member remains', () => {
    const list: MealMemberRule[] = [
      member('host', { role: 'host' }),
      member('m', { joinedAt: 10 }),
    ];
    const result = afterLeave(list, 'm');
    expect(result.cancel).toBe(false);
    expect(result.newHostKey).toBeNull();
    expect(result.members.find((entry) => entry.key === 'host')?.role).toBe('host');
    expect(result.members.find((entry) => entry.key === 'm')?.status).toBe('left');
  });
});
