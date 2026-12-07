import { MEAL_ERRORS, haversineM } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  addUser,
  call,
  closeMealRigs,
  errorOf,
  makeMealRig,
  readData,
  rebootMealRig,
  seedDeckPlaces,
  signIn,
} from './meals-rig.fixture';

const MEAL_ID = '01901234-5678-7abc-8def-0123456789ab';

afterEach(closeMealRigs);

describe('meals rig', () => {
  it('answers health.ping', async () => {
    const rig = makeMealRig();
    const response = await call(rig, null, 'health.ping');
    expect(readData(response)).toEqual({ ok: true });
  });

  it('answers MEAL_NOT_FOUND for an unknown meal', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const response = await call(rig, cookie, 'meals.get', { id: MEAL_ID });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response)).toMatchObject({
      httpStatus: 404,
      code: 'NOT_FOUND',
      message: MEAL_ERRORS.MEAL_NOT_FOUND,
    });
  });

  it('keeps its rows across a reboot', async () => {
    const rig = makeMealRig();
    addUser(rig.h, { displayName: '重開後還在' });
    const before = rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };

    const next = await rebootMealRig(rig);
    const after = next.h.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
    expect(after.n).toBe(before.n);
    expect(after.n).toBeGreaterThan(0);
    expect(readData(await call(next, null, 'health.ping'))).toEqual({ ok: true });
  });

  it('seeds eight active, always-open places within 800 m of the gate', () => {
    const rig = makeMealRig();
    const ids = seedDeckPlaces(rig.h, GATE, 8);
    expect(new Set(ids).size).toBe(8);

    const place = rig.h.sqlite.prepare('SELECT lat, lng, status FROM places WHERE id = ?');
    for (const id of ids) {
      const row = place.get(id) as { lat: number; lng: number; status: string } | undefined;
      expect(row?.status).toBe('active');
      expect(haversineM(GATE, { lat: row?.lat ?? 0, lng: row?.lng ?? 0 })).toBeLessThanOrEqual(800);
    }
  });
});
