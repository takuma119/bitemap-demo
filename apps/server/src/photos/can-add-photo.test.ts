import { createFakeClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import type { DbHandle } from '../db';
import { PresenceStore } from '../presence/store';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { MemoryMediaStore } from './media-store';
import {
  MON_NOW,
  RecordingEventHub,
  TOWN_CENTER,
  addUser,
  closeHandles,
  insertPlace,
  insertVisit,
  newDb,
} from './photos-rig.fixture';

afterEach(closeHandles);

function makeCaller(h: DbHandle, userId: string | null) {
  const clock = createFakeClock(MON_NOW);
  const ctx: Context = {
    userId,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new RecordingEventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
    media: new MemoryMediaStore(),
  };
  return appRouter.createCaller(ctx);
}

describe('places.get canAddPhoto', () => {
  it('is true for creator and counted visitor, false for dwelling/voided/stranger/anonymous', async () => {
    const h = newDb();
    const creator = addUser(h);
    const visitor = addUser(h);
    const dweller = addUser(h);
    const voider = addUser(h);
    const stranger = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: creator });

    insertVisit(h, { userId: visitor, placeId, status: 'counted' });
    insertVisit(h, { userId: dweller, placeId, status: 'dwelling' });
    insertVisit(h, { userId: voider, placeId, status: 'voided' });

    expect((await makeCaller(h, creator).places.get({ id: placeId })).canAddPhoto).toBe(true);
    expect((await makeCaller(h, visitor).places.get({ id: placeId })).canAddPhoto).toBe(true);
    expect((await makeCaller(h, dweller).places.get({ id: placeId })).canAddPhoto).toBe(false);
    expect((await makeCaller(h, voider).places.get({ id: placeId })).canAddPhoto).toBe(false);
    expect((await makeCaller(h, stranger).places.get({ id: placeId })).canAddPhoto).toBe(false);
    expect((await makeCaller(h, null).places.get({ id: placeId })).canAddPhoto).toBe(false);
  });
});
