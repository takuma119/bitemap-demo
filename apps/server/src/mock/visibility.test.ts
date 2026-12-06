import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { hidesMock, isMockUser } from './visibility';

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function makeDb(): DbHandle {
  const h = createTestDb();
  handles.push(h);
  return h;
}

describe('mock visibility', () => {
  it('hides every mock row when MOCK_WORLD is off, even from an anonymous viewer', () => {
    const h = makeDb();
    const viewer = createUserWithProfile(h.sqlite);
    expect(hidesMock(h, null, false)).toBe(true);
    expect(hidesMock(h, viewer, false)).toBe(true);
  });

  it('hides mock rows from a viewer who turned 示範資料 off', () => {
    const h = makeDb();
    const viewer = createUserWithProfile(h.sqlite);
    h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(viewer);
    expect(hidesMock(h, viewer, true)).toBe(true);
    expect(hidesMock(h, null, true)).toBe(false);
  });

  it('shows mock rows to a viewer who kept 示範資料 on, or has no profile', () => {
    const h = makeDb();
    const viewer = createUserWithProfile(h.sqlite);
    expect(hidesMock(h, viewer, true)).toBe(false);
    expect(hidesMock(h, 'not-a-user', true)).toBe(false);
  });

  it('tells a mock persona from a real user', () => {
    const h = makeDb();
    const real = createUserWithProfile(h.sqlite);
    const mock = createUserWithProfile(h.sqlite, { is_mock: 1 });
    expect(isMockUser(h, mock)).toBe(true);
    expect(isMockUser(h, real)).toBe(false);
  });
});
