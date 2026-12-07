import { createFakeClock } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { serverEventSchema } from '../../realtime/events';
import { DEV_APP_SECRET, deriveAppKeys } from '../../secrets';
import { seedBase } from '../../seed/base';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = 1_800_000_000_000;
const ID = '01901234-5678-7abc-8def-0123456789ab';
const MEAL_ID = '01901234-5678-7abc-8def-0123456789ac';
const GHOST_ID = 'AbCdEfGh_-012345';

/**
 * WP3.2 replaced these stubs with real handlers; WP3.8 implemented the safety
 * contacts and report list. Every other new procedure is still a stub until
 * its own WP lands.
 */
const IMPLEMENTED = new Set([
  'safety.goInvisible',
  'safety.contacts.list',
  'safety.contacts.add',
  'safety.contacts.update',
  'safety.contacts.remove',
  'safety.reports.list',
  'me.setHomeZone',
  'me.privacy',
]);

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
    keys: deriveAppKeys(DEV_APP_SECRET),
  };
  return appRouter.createCaller(ctx);
}

/** The procedures the WP3.2/3.3/3.4/3.7/3.8 contract adds, with their kind. */
const NEW_PROCEDURES = [
  ['intents.mine', 'query'],
  ['intents.upsert', 'mutation'],
  ['intents.end', 'mutation'],
  ['requests.inbox', 'query'],
  ['requests.send', 'mutation'],
  ['requests.accept', 'mutation'],
  ['requests.remove', 'mutation'],
  ['precise.active', 'query'],
  ['precise.start', 'mutation'],
  ['precise.stop', 'mutation'],
  ['safety.goInvisible', 'mutation'],
  ['safety.contacts.list', 'query'],
  ['safety.contacts.add', 'mutation'],
  ['safety.contacts.update', 'mutation'],
  ['safety.contacts.remove', 'mutation'],
  ['safety.reports.list', 'query'],
  ['me.setHomeZone', 'mutation'],
  ['me.privacy', 'query'],
] as const;

interface ProcedureDef {
  _def?: { type?: string };
}

/** The registered procedure at a dotted path, typed loosely for the contract check. */
function procedure(name: string): ProcedureDef | undefined {
  const router = appRouter as unknown as {
    _def: { procedures: Record<string, ProcedureDef | undefined> };
  };
  return router._def.procedures[name];
}

const INTENT = { foodKey: 'ramen', untilAt: NOW + 60 * 60_000, seats: 2, audience: 'nearby' };
const PRECISE_START = { friendIds: [ID], duration: '15m', consent: true };

/** Ten distinct v7 ids: the maximum target count for one precise share. */
const TEN_FRIEND_IDS = Array.from(
  { length: 10 },
  (_, index) => `01901234-5678-7abc-8def-0123456789${index.toString(16).padStart(2, '0')}`,
);

/** Valid input for every procedure, so the auth guard is what runs. */
const VALID_INPUT: Record<string, unknown> = {
  'intents.mine': undefined,
  'intents.upsert': INTENT,
  'intents.end': undefined,
  'requests.inbox': undefined,
  'requests.send': { ghostId: GHOST_ID, body: '要不要一起吃拉麵？' },
  'requests.accept': { id: ID },
  'requests.remove': { id: ID },
  'precise.active': undefined,
  'precise.start': PRECISE_START,
  'precise.stop': undefined,
  'safety.goInvisible': undefined,
  'safety.contacts.list': undefined,
  'safety.contacts.add': { name: '阿明', phone: '0912345678' },
  'safety.contacts.update': { id: ID, name: '阿明' },
  'safety.contacts.remove': { id: ID },
  'safety.reports.list': undefined,
  'me.setHomeZone': { zone: { lat: 24.95, lng: 121.24 } },
  'me.privacy': undefined,
};

/** Calls a dotted procedure path through the caller proxy. */
function call(
  caller: ReturnType<typeof callerFor>,
  path: string,
  input: unknown,
): Promise<unknown> {
  const [group, ...rest] = path.split('.') as [string, ...string[]];
  let target = (caller as unknown as Record<string, unknown>)[group];
  for (const key of rest.slice(0, -1)) {
    target = (target as Record<string, unknown>)[key];
  }
  const callable = (target as Record<string, (value?: unknown) => Promise<unknown>>)[
    rest[rest.length - 1] as string
  ];
  return callable!(input);
}

describe('social contract 2 (WP3.2/3.3/3.4/3.7/3.8)', () => {
  it('registers every procedure with the right kind', () => {
    for (const [name, kind] of NEW_PROCEDURES) {
      const def = procedure(name);
      expect(def, name).toBeDefined();
      expect(def?._def?.type, name).toBe(kind);
    }
  });

  it('keeps every new procedure signed-in only', async () => {
    const caller = callerFor(makeDb(), null);
    for (const [name] of NEW_PROCEDURES) {
      await expect(call(caller, name, VALID_INPUT[name]), name).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('reaches the NOT_IMPLEMENTED stub with valid input', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    for (const [name] of NEW_PROCEDURES) {
      // WP3.3 implemented the intents, WP3.4 the requests, WP3.7 the precise share.
      if (name.startsWith('intents.') || name.startsWith('requests.')) continue;
      if (name.startsWith('precise.')) continue;
      if (IMPLEMENTED.has(name)) continue;
      await expect(call(caller, name, VALID_INPUT[name]), name).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
    }
  });

  it('rejects input at the documented boundaries but accepts the edge values', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    const bad: ReadonlyArray<readonly [string, unknown]> = [
      ['requests.send', { ghostId: GHOST_ID, body: '' }],
      ['requests.send', { ghostId: GHOST_ID, body: '   ' }],
      ['requests.send', { ghostId: GHOST_ID, body: 'x'.repeat(81) }],
      ['intents.upsert', { ...INTENT, seats: 0 }],
      ['intents.upsert', { ...INTENT, seats: 4 }],
      ['precise.start', { ...PRECISE_START, friendIds: [] }],
      ['precise.start', { ...PRECISE_START, friendIds: Array(11).fill(ID) }],
      ['precise.start', { ...PRECISE_START, consent: false }],
      ['precise.start', { ...PRECISE_START, duration: 'meal' }],
      ['precise.start', { ...PRECISE_START, mealId: MEAL_ID }],
      ['safety.contacts.add', { name: 'x'.repeat(21), phone: '0912345678' }],
    ];
    for (const [name, input] of bad) {
      await expect(call(caller, name, input), name).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
    }

    // WP3.3's intents accept the boundary seats and run for real.
    await expect(call(caller, 'intents.upsert', { ...INTENT, seats: 1 })).resolves.toMatchObject({
      seats: 1,
    });
    await expect(call(caller, 'intents.upsert', { ...INTENT, seats: 3 })).resolves.toMatchObject({
      seats: 3,
    });

    // WP3.4's requests.send validates the body and then resolves the ghost.
    await expect(
      call(caller, 'requests.send', { ghostId: GHOST_ID, body: 'x'.repeat(80) }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // WP3.8: a contact at the 20-character name boundary is stored as E.164.
    await expect(
      call(caller, 'safety.contacts.add', { name: 'x'.repeat(20), phone: '0912345678' }),
    ).resolves.toMatchObject({ name: 'x'.repeat(20), phone: '+886912345678' });

    // WP3.7: precise runs for real, so the accepted edges reach the domain
    // checks (a non-friend target, an inactive meal) instead of a stub.
    await expect(
      call(caller, 'precise.start', { ...PRECISE_START, friendIds: TEN_FRIEND_IDS }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      call(caller, 'precise.start', {
        friendIds: [ID],
        duration: 'meal',
        mealId: MEAL_ID,
        consent: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(caller, 'precise.active', undefined)).resolves.toEqual({
      mine: null,
      visible: [],
    });
    await expect(call(caller, 'precise.stop', undefined)).resolves.toEqual({ ok: true });
  });

  it('accepts the three precise event shapes and rejects a bare sharer id', () => {
    expect(
      serverEventSchema.safeParse({ type: 'precise', sharerId: ID, lat: 24.9, lng: 121.2, at: NOW })
        .success,
    ).toBe(true);
    expect(
      serverEventSchema.safeParse({ type: 'precise', sharerId: ID, privacyZone: true, at: NOW })
        .success,
    ).toBe(true);
    expect(
      serverEventSchema.safeParse({ type: 'precise', sharerId: ID, ended: true }).success,
    ).toBe(true);
    expect(serverEventSchema.safeParse({ type: 'precise', sharerId: ID }).success).toBe(false);
  });
});
