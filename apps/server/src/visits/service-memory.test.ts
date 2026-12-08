import { DWELL_MS } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { BASE_NOW, ORIGIN, at, createVisitsRig, type VisitsRig } from './visits-rig.fixture';

const rigs: VisitsRig[] = [];

afterEach(() => {
  for (const rig of rigs) {
    rig.close();
  }
  rigs.length = 0;
});

describe('VisitService in-memory location privacy', () => {
  it('clears lastAccurateFix once not dwelling and prunes the user entry after a far fix', () => {
    const rig = createVisitsRig(BASE_NOW);
    rigs.push(rig);
    const user = rig.createUser();
    rig.createPlace({ eastM: 0, northM: 0 });

    const near = at(ORIGIN, 0, 10);
    const nearFix = { lat: near.lat, lng: near.lng, accuracy: 10, spoofed: false };

    // Enter dwelling
    rig.service.onFix(user, nearFix, null, rig.clock.now());
    expect(rig.service.debugEntry(user)?.lastAccurateFix).toBeNull();
    rig.clock.advance(15_000);
    rig.service.onFix(user, nearFix, null, rig.clock.now());
    rig.clock.advance(15_000);
    const entered = rig.service.onFix(user, nearFix, null, rig.clock.now());
    expect(entered?.status).toBe('dwelling');
    expect(rig.service.debugEntry(user)?.lastAccurateFix).toEqual({ lat: near.lat, lng: near.lng });

    // Dwell to counted
    const target = entered!.arrivedAt + DWELL_MS;
    while (rig.clock.now() < target) {
      const stepMs = Math.min(15_000, target - rig.clock.now());
      rig.clock.advance(stepMs);
      rig.service.onFix(user, nearFix, null, rig.clock.now());
    }
    rig.service.tickAll(rig.clock.now());

    // After count (done state), no coordinates are retained
    expect(rig.service.debugEntry(user)?.stateKind).toBe('done');
    expect(rig.service.debugEntry(user)?.lastAccurateFix).toBeNull();

    // Fix 500 m away transitions to none and removes the user entry completely
    rig.clock.advance(10_000);
    const far = at(ORIGIN, 500, 0);
    rig.service.onFix(
      user,
      { lat: far.lat, lng: far.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    expect(rig.service.debugEntry(user)).toBeUndefined();
  });
});
