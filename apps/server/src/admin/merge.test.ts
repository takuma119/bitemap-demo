import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { resolveUniqueConflictsAndMove } from './merge';

describe('resolveUniqueConflictsAndMove', () => {
  it('deletes only colliding drop-side rows on a 3-column unique index and moves the rest', () => {
    const sqlite = new Database(':memory:');
    sqlite.exec(`
      CREATE TABLE synthetic_votes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        place_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        tag_key TEXT NOT NULL,
        UNIQUE(place_id, user_id, tag_key)
      );
    `);

    const insert = sqlite.prepare(
      'INSERT INTO synthetic_votes (place_id, user_id, tag_key) VALUES (?, ?, ?)',
    );
    // Keep side
    insert.run('keep', 'u1', 'spicy');
    insert.run('keep', 'u1', 'quiet');
    // Drop side: (u1, spicy) collides; (u1, cheap) and (u2, spicy) do not
    insert.run('drop', 'u1', 'spicy');
    insert.run('drop', 'u1', 'cheap');
    insert.run('drop', 'u2', 'spicy');

    const res = resolveUniqueConflictsAndMove(
      sqlite,
      'synthetic_votes',
      'place_id',
      'keep',
      'drop',
    );
    expect(res).toEqual({ moved: 2, mergedAway: 1 });

    const remaining = sqlite
      .prepare('SELECT place_id, user_id, tag_key FROM synthetic_votes ORDER BY user_id, tag_key')
      .all() as Array<{ place_id: string; user_id: string; tag_key: string }>;
    expect(remaining).toEqual([
      { place_id: 'keep', user_id: 'u1', tag_key: 'cheap' },
      { place_id: 'keep', user_id: 'u1', tag_key: 'quiet' },
      { place_id: 'keep', user_id: 'u1', tag_key: 'spicy' },
      { place_id: 'keep', user_id: 'u2', tag_key: 'spicy' },
    ]);

    sqlite.close();
  });

  it('respects partial unique index WHERE predicates so non-matching rows are moved, not deleted', () => {
    const sqlite = new Database(':memory:');
    sqlite.exec(`
      CREATE TABLE synthetic_partial (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        a TEXT NOT NULL,
        place_id TEXT NOT NULL,
        status TEXT NOT NULL
      );
      CREATE UNIQUE INDEX synthetic_partial_unique
        ON synthetic_partial (a, place_id)
        WHERE status = 'x';
    `);

    const insert = sqlite.prepare(
      'INSERT INTO synthetic_partial (a, place_id, status) VALUES (?, ?, ?)',
    );
    // keep has (a1, K, 'y'), drop has (a1, D, 'x') -> moved, not deleted
    insert.run('a1', 'K', 'y');
    insert.run('a1', 'D', 'x');
    // keep has (a2, K, 'x'), drop has (a2, D, 'x') -> drop row deleted (merged away)
    insert.run('a2', 'K', 'x');
    insert.run('a2', 'D', 'x');
    // keep has (a3, K, 'x'), drop has (a3, D, 'y') -> moved
    insert.run('a3', 'K', 'x');
    insert.run('a3', 'D', 'y');

    const res = resolveUniqueConflictsAndMove(sqlite, 'synthetic_partial', 'place_id', 'K', 'D');
    expect(res).toEqual({ moved: 2, mergedAway: 1 });

    const remaining = sqlite
      .prepare('SELECT a, place_id, status FROM synthetic_partial ORDER BY a, status')
      .all() as Array<{ a: string; place_id: string; status: string }>;
    expect(remaining).toEqual([
      { a: 'a1', place_id: 'K', status: 'x' },
      { a: 'a1', place_id: 'K', status: 'y' },
      { a: 'a2', place_id: 'K', status: 'x' },
      { a: 'a3', place_id: 'K', status: 'x' },
      { a: 'a3', place_id: 'K', status: 'y' },
    ]);

    sqlite.close();
  });
});
