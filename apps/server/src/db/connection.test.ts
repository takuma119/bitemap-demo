import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { openDb, type DbHandle } from './index';

function pragma(h: DbHandle, name: string): unknown {
  return h.sqlite.pragma(name, { simple: true });
}

describe('openDb pragmas', () => {
  it('uses WAL, enforces foreign keys and waits 5 s on a file database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bitemap-db-'));
    const h = openDb(join(dir, 'x.db'));
    try {
      expect(String(pragma(h, 'journal_mode'))).toBe('wal');
      expect(Number(pragma(h, 'foreign_keys'))).toBe(1);
      expect(Number(pragma(h, 'busy_timeout'))).toBe(5_000);
    } finally {
      h.close();
    }
  });

  it('enforces foreign keys on an in-memory database', () => {
    const h = openDb(':memory:');
    try {
      expect(Number(pragma(h, 'foreign_keys'))).toBe(1);
    } finally {
      h.close();
    }
  });
});
