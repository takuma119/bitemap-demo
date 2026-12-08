import { PRESENCE_UPDATE_MIN_INTERVAL_MS } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { afterEach, describe, expect, it } from 'vitest';

import { PresenceStore } from '../../presence/store';
import {
  BASE_NOW,
  ORIGIN,
  at,
  createStampsCaller,
  createVisitsRig,
  type VisitsRig,
} from '../../visits/visits-rig.fixture';

const rigs: VisitsRig[] = [];

function makeRig(initialNow = BASE_NOW): VisitsRig {
  const rig = createVisitsRig(initialNow);
  rigs.push(rig);
  return rig;
}

afterEach(() => {
  for (const rig of rigs) {
    rig.close();
  }
  rigs.length = 0;
});

async function expectTrpcCode(promise: Promise<unknown>, code: TRPCError['code']): Promise<void> {
  try {
    await promise;
    expect.fail(`expected TRPCError(${code}), but resolved`);
  } catch (error) {
    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe(code);
  }
}

describe('stamps router & presence.update wiring', () => {
  it('every stamps.* procedure rejects anonymous callers with UNAUTHORIZED', async () => {
    const rig = makeRig();
    const anon = createStampsCaller(rig, { userId: null });
    const fakeId = rig.nextId();
    const fakePlaceId = rig.nextId();

    await expectTrpcCode(anon.stamps.current(), 'UNAUTHORIZED');
    await expectTrpcCode(anon.stamps.visit({ visitId: fakeId }), 'UNAUTHORIZED');
    await expectTrpcCode(anon.stamps.press({ visitId: fakeId }), 'UNAUTHORIZED');
    await expectTrpcCode(anon.stamps.skip({ visitId: fakeId }), 'UNAUTHORIZED');
    await expectTrpcCode(anon.stamps.switchCandidates({ visitId: fakeId }), 'UNAUTHORIZED');
    await expectTrpcCode(
      anon.stamps.switchPlace({ visitId: fakeId, placeId: fakePlaceId }),
      'UNAUTHORIZED',
    );
    await expectTrpcCode(anon.stamps.comment({ visitId: fakeId, text: '好吃' }), 'UNAUTHORIZED');
    await expectTrpcCode(anon.stamps.notifyWhenCounted({ visitId: fakeId }), 'UNAUTHORIZED');
  });

  it('stamps.* procedures reject malformed ids and invalid comment text with BAD_REQUEST', async () => {
    const rig = makeRig();
    const userId = rig.createUser();
    const caller = createStampsCaller(rig, { userId });
    const validId = rig.nextId();
    const badId = 'not-a-uuidv7';

    await expectTrpcCode(caller.stamps.visit({ visitId: badId }), 'BAD_REQUEST');
    await expectTrpcCode(caller.stamps.press({ visitId: badId }), 'BAD_REQUEST');
    await expectTrpcCode(caller.stamps.skip({ visitId: badId }), 'BAD_REQUEST');
    await expectTrpcCode(caller.stamps.switchCandidates({ visitId: badId }), 'BAD_REQUEST');
    await expectTrpcCode(
      caller.stamps.switchPlace({ visitId: badId, placeId: validId }),
      'BAD_REQUEST',
    );
    await expectTrpcCode(
      caller.stamps.switchPlace({ visitId: validId, placeId: badId }),
      'BAD_REQUEST',
    );
    await expectTrpcCode(caller.stamps.comment({ visitId: badId, text: '好吃' }), 'BAD_REQUEST');
    await expectTrpcCode(caller.stamps.comment({ visitId: validId, text: '   ' }), 'BAD_REQUEST');
    await expectTrpcCode(
      caller.stamps.comment({ visitId: validId, text: '一'.repeat(31) }),
      'BAD_REQUEST',
    );
    await expectTrpcCode(caller.stamps.notifyWhenCounted({ visitId: badId }), 'BAD_REQUEST');
  });

  it('presence.update with navPlaceId returns visit {status: dwelling, nav: true} after two fixes ≥ 5 s apart', async () => {
    const rig = makeRig();
    const userId = rig.createUser();
    const place = rig.createPlace({ eastM: 0, northM: 0, name: '巷口拉麵' });
    const presence = new PresenceStore({ clock: rig.clock });
    const caller = createStampsCaller(rig, { userId, presence });
    const pos = at(ORIGIN, 0, 10);

    const first = await caller.presence.update({
      lat: pos.lat,
      lng: pos.lng,
      accuracy: 10,
      at: rig.clock.now(),
      navPlaceId: place.id,
    });
    expect(first.visit).toBeNull();

    rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS);

    const second = await caller.presence.update({
      lat: pos.lat,
      lng: pos.lng,
      accuracy: 10,
      at: rig.clock.now(),
      navPlaceId: place.id,
    });
    expect(second.visit).not.toBeNull();
    expect(second.visit!.placeId).toBe(place.id);
    expect(second.visit!.status).toBe('dwelling');
    expect(second.visit!.nav).toBe(true);
  });
});
