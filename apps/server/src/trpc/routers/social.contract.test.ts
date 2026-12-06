import { createFakeClock } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { DEV_APP_SECRET, deriveAppKeys } from '../../secrets';
import { seedBase } from '../../seed/base';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = 1_800_000_000_000;
const ID = '01901234-5678-7abc-8def-0123456789ab';
const CLIENT_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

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

/** The procedures the WP3.1/3.5/3.6 contract adds, with their kind. */
const SOCIAL_PROCEDURES = [
  ['presence.snapshot', 'query'],
  ['people.ghost', 'query'],
  ['friends.list', 'query'],
  ['friends.overview', 'query'],
  ['friends.search', 'query'],
  ['friends.incoming', 'query'],
  ['friends.suggestions', 'query'],
  ['friends.myQr', 'query'],
  ['friends.request', 'mutation'],
  ['friends.respond', 'mutation'],
  ['friends.remove', 'mutation'],
  ['friends.addByQr', 'mutation'],
  ['conversations.list', 'query'],
  ['conversations.get', 'query'],
  ['conversations.messages', 'query'],
  ['conversations.badge', 'query'],
  ['conversations.send', 'mutation'],
  ['conversations.markRead', 'mutation'],
  ['conversations.mute', 'mutation'],
  ['conversations.openDm', 'mutation'],
  ['safety.blocks.list', 'query'],
  ['safety.blocks.add', 'mutation'],
  ['safety.blocks.remove', 'mutation'],
  ['safety.reports.create', 'mutation'],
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

/** Valid input for every procedure, so the auth guard is what runs. */
const VALID_INPUT: Record<string, unknown> = {
  'presence.snapshot': {
    bbox: { west: 121.2, south: 24.9, east: 121.3, north: 25.0 },
  },
  'people.ghost': { ghostId: 'AbCdEfGh_-012345' },
  'friends.search': { q: 'ajer01' },
  'friends.request': { userId: ID },
  'friends.respond': { requestId: ID, accept: true },
  'friends.remove': { userId: ID },
  'friends.addByQr': { token: 'token' },
  'conversations.list': {},
  'conversations.get': { conversationId: ID },
  'conversations.messages': { conversationId: ID },
  'conversations.send': { conversationId: ID, body: '嗨', clientId: CLIENT_ID },
  'conversations.markRead': { conversationId: ID, messageId: 'm1' },
  'conversations.mute': { conversationId: ID, on: true },
  'conversations.openDm': { userId: ID },
  'conversations.badge': {},
  'safety.blocks.list': {},
  'safety.blocks.add': { userId: ID },
  'safety.blocks.remove': { userId: ID },
  'safety.reports.create': { targetKind: 'user', targetId: ID, reason: 'other' },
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

describe('social contract (WP3.1/3.5/3.6)', () => {
  it('registers every procedure with the right kind', () => {
    for (const [name, kind] of SOCIAL_PROCEDURES) {
      const def = procedure(name);
      expect(def, name).toBeDefined();
      expect(def?._def?.type, name).toBe(kind);
    }
  });

  it('keeps every social procedure signed-in only', async () => {
    const caller = callerFor(makeDb(), null);
    for (const [name] of SOCIAL_PROCEDURES) {
      await expect(call(caller, name, VALID_INPUT[name]), name).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('rejects bad input before the stub body runs', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    const bad: ReadonlyArray<readonly [string, unknown]> = [
      ['presence.snapshot', {}],
      ['people.ghost', { ghostId: 'short' }],
      ['friends.search', { q: '   ' }],
      ['friends.request', { userId: 'nope' }],
      ['friends.respond', { requestId: ID }],
      ['friends.addByQr', { token: '' }],
      ['conversations.messages', { conversationId: ID, limit: 51 }],
      ['conversations.send', { conversationId: ID, body: '   ', clientId: CLIENT_ID }],
      ['conversations.openDm', { userId: 'nope' }],
      ['safety.blocks.add', { userId: 'nope' }],
      ['safety.reports.create', { targetKind: 'user', targetId: ID, reason: 'spam' }],
    ];
    for (const [name, input] of bad) {
      await expect(call(caller, name, input), name).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
    }
  });

  it('answers signed-in calls with NOT_IMPLEMENTED for the remaining stubs', async () => {
    const h = makeDb();
    const caller = callerFor(h, createUserWithProfile(h.sqlite));
    // WP3.1 landed presence and people; WP3.6 landed conversations and safety.
    const stubs = SOCIAL_PROCEDURES.filter(
      ([name]) =>
        !name.startsWith('presence.') &&
        !name.startsWith('people.') &&
        !name.startsWith('conversations.') &&
        !name.startsWith('safety.'),
    );
    for (const [name] of stubs) {
      await expect(call(caller, name, VALID_INPUT[name]), name).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
      });
    }
  });
});
