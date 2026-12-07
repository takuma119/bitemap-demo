/**
 * WP3.9: the mock history groups same-day visits into past group meals so the
 * 一個人吃 filter (solo share, §13) can tell places apart.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { all, maybeStr, num, one, str } from '../db/test-fixtures';
import { computePlaceStats, type StatsVisit } from '../stats/revisit';
import { seedBase } from './base';
import { MOCK_SEED, seedMock } from './mock';

const NOW = Date.parse('2026-12-07T12:08:00+08:00');

let handle: DbHandle | undefined;

beforeAll(() => {
  handle = createTestDb();
  seedBase(handle);
  seedMock(handle, { now: NOW, seed: MOCK_SEED });
}, 180_000);

afterAll(() => {
  handle?.close();
  handle = undefined;
});

function db(): DbHandle {
  if (handle === undefined) throw new Error('test database is not open');
  return handle;
}

function statsVisitsFromDb(): StatsVisit[] {
  return all(db().sqlite, "SELECT * FROM visits WHERE status = 'counted'").map((visit) => ({
    userId: str(visit['user_id']),
    placeId: str(visit['place_id']),
    visitDay: str(visit['visit_day']),
    countedAt: num(visit['counted_at']),
    mealId: maybeStr(visit['meal_id']),
  }));
}

function historyMealIds(): string[] {
  return all(db().sqlite, 'SELECT DISTINCT meal_id FROM visits WHERE meal_id IS NOT NULL').map(
    (row) => str(row['meal_id']),
  );
}

describe('seedMock group meals', () => {
  it('varies solo share across visited places', () => {
    const places = all(
      db().sqlite,
      `SELECT v.place_id AS id,
              COUNT(*) AS total,
              SUM(CASE WHEN v.meal_id IS NULL THEN 1 ELSE 0 END) AS solo
         FROM visits v
         JOIN places p ON p.id = v.place_id
        WHERE p.is_mock = 1 AND v.status = 'counted'
        GROUP BY v.place_id
       HAVING COUNT(*) >= 10`,
    );
    expect(places.length).toBeGreaterThanOrEqual(30);
    let highSolo = 0;
    let lowSolo = 0;
    for (const place of places) {
      const total = num(place['total']);
      const solo = num(place['solo']);
      if (solo / total >= 0.5) highSolo += 1;
      else lowSolo += 1;
    }
    expect(highSolo).toBeGreaterThanOrEqual(15);
    expect(lowSolo).toBeGreaterThanOrEqual(15);

    const counts = one(
      db().sqlite,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN meal_id IS NOT NULL THEN 1 ELSE 0 END) AS grouped
         FROM visits
        WHERE status = 'counted'`,
    );
    const share = num(counts['grouped']) / num(counts['total']);
    expect(share).toBeGreaterThanOrEqual(0.2);
    expect(share).toBeLessThanOrEqual(0.6);
  });

  it('links every group visit to a joined member of a past mock meal', () => {
    const visits = all(
      db().sqlite,
      `SELECT v.user_id AS user_id, v.place_id AS place_id, v.visit_day AS visit_day,
              v.arrived_at AS arrived_at, m.id AS meal_id, m.is_mock AS is_mock,
              m.state AS state, m.mode AS mode, m.decision_kind AS decision_kind,
              m.place_id AS meal_place_id, mm.status AS member_status,
              mm.arrived_at AS member_arrived_at
         FROM visits v
         JOIN meals m ON m.id = v.meal_id
         LEFT JOIN meal_members mm ON mm.meal_id = m.id AND mm.user_id = v.user_id
        WHERE v.meal_id IS NOT NULL`,
    );
    expect(visits.length).toBeGreaterThan(0);
    for (const visit of visits) {
      expect(num(visit['is_mock'])).toBe(1);
      expect(str(visit['state'])).toBe('done');
      expect(str(visit['mode'])).toBe('fixed');
      expect(str(visit['decision_kind'])).toBe('fixed');
      expect(str(visit['meal_place_id'])).toBe(str(visit['place_id']));
      expect(str(visit['member_status'])).toBe('joined');
      expect(num(visit['member_arrived_at'])).toBe(num(visit['arrived_at']));
    }

    const groups = all(
      db().sqlite,
      `SELECT meal_id, COUNT(*) AS size,
              COUNT(DISTINCT place_id) AS places,
              COUNT(DISTINCT visit_day) AS days
         FROM visits
        WHERE meal_id IS NOT NULL
        GROUP BY meal_id`,
    );
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(num(group['size'])).toBeGreaterThanOrEqual(2);
      expect(num(group['size'])).toBeLessThanOrEqual(4);
      expect(num(group['places'])).toBe(1);
      expect(num(group['days'])).toBe(1);
    }
  });

  it('gives every history meal 2–4 members with exactly one linked visit each', () => {
    const meals = historyMealIds();
    expect(meals.length).toBeGreaterThan(0);
    for (const mealId of meals) {
      const members = all(
        db().sqlite,
        'SELECT user_id FROM meal_members WHERE meal_id = ? ORDER BY user_id',
        mealId,
      );
      expect(members.length).toBeGreaterThanOrEqual(2);
      expect(members.length).toBeLessThanOrEqual(4);
      for (const member of members) {
        const linked = one(
          db().sqlite,
          'SELECT COUNT(*) AS c FROM visits WHERE meal_id = ? AND user_id = ?',
          mealId,
          str(member['user_id']),
        );
        expect(num(linked['c'])).toBe(1);
      }
    }
  });

  it('stores stats recomputed from the linked visits', () => {
    const placeIds = all(db().sqlite, 'SELECT id FROM places WHERE is_mock = 1').map((place) =>
      str(place['id']),
    );
    const expected = computePlaceStats(statsVisitsFromDb(), NOW, placeIds);
    const stored = all(db().sqlite, 'SELECT * FROM place_stats');
    expect(stored).toHaveLength(placeIds.length);
    for (const row of stored) {
      const want = expected.get(str(row['place_id']));
      expect(want).toBeDefined();
      if (want === undefined) continue;
      expect(num(row['visitors_180d'])).toBe(want.visitors);
      expect(num(row['returners_180d'])).toBe(want.returners);
      expect(num(row['stamps_7d'])).toBe(want.stamps7d);
      expect(num(row['score'])).toBeCloseTo(want.score, 9);
      expect(num(row['revisit_rate'])).toBeCloseTo(want.revisitRate ?? 0, 9);
      expect(num(row['solo_share'])).toBeCloseTo(want.soloShare ?? 0, 9);
    }
  });

  it('keeps every history meal in the past', () => {
    const rows = all(
      db().sqlite,
      `SELECT m.id AS id, m.meet_at AS meet_at
         FROM meals m
        WHERE m.id IN (SELECT DISTINCT meal_id FROM visits WHERE meal_id IS NOT NULL)`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(num(row['meet_at'])).toBeLessThan(NOW);
  });
});
