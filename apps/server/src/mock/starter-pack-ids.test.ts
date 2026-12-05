import { fixedClock, id } from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { all, createUserWithProfile, str, type DbRow } from '../db/test-fixtures';
import { seedBase } from '../seed/base';
import { seedMock } from '../seed/mock';
import { createStarterPack } from './starter-pack';

const NOW = Date.parse('2026-12-07T12:08:00+08:00');

let handle: DbHandle | undefined;
let userId = '';
let mealRows: DbRow[] = [];

beforeAll(() => {
  handle = createTestDb();
  seedBase(handle);
  seedMock(handle, { now: NOW });
  userId = createUserWithProfile(handle.sqlite, {
    phone_e164: '+886912345680',
    is_mock: 0,
  });
  expect(createStarterPack(handle, userId, fixedClock(NOW))).toEqual({ created: true });
  mealRows = all(handle.sqlite, 'SELECT id FROM meals');
}, 180_000);

afterAll(() => {
  handle?.close();
  handle = undefined;
});

describe('starter pack meal ids', () => {
  it('writes every pack meal with a UUIDv7 id', () => {
    expect(mealRows.length).toBeGreaterThan(0);
    for (const row of mealRows) {
      expect(id.safeParse(str(row['id'])).success, str(row['id'])).toBe(true);
    }
  });
});
