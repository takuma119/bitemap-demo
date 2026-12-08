import { describe, expect, it } from 'vitest';

import { createTestDb } from './index';

interface QueryPlanRow {
  detail: string;
}

function explain(h: ReturnType<typeof createTestDb>, sql: string, ...params: unknown[]): string[] {
  const rows = h.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as QueryPlanRow[];
  return rows.map((row) => row.detail);
}

describe('jobs indexes', () => {
  it('uses jobs_kind_payload_key_idx for mock driver hasKey', () => {
    const h = createTestDb();
    try {
      const plan = explain(
        h,
        `SELECT 1 AS one FROM jobs
          WHERE kind = 'mock.react' AND json_extract(payload, '$.key') = ?
          LIMIT 1`,
        'test-key',
      ).join('\n');

      expect(plan).toMatch(/USING (COVERING )?INDEX jobs_kind_payload_key_idx/);
      expect(plan).not.toContain('SCAN jobs');
    } finally {
      h.close();
    }
  });

  it('uses jobs_kind_dedupe_idx for open-tables hasTableKey', () => {
    const h = createTestDb();
    try {
      const plan = explain(
        h,
        `SELECT 1 AS one FROM jobs
        WHERE kind = 'mock.table' AND dedupe_key = ?
        LIMIT 1`,
        'test-key',
      ).join('\n');

      expect(plan).toMatch(/USING (COVERING )?INDEX jobs_kind_dedupe_idx/);
      expect(plan).not.toContain('SCAN jobs');
    } finally {
      h.close();
    }
  });
});
