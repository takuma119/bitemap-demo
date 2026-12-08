import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { main } from '../../scripts/mock-wipe';
import { planWipe } from './wipe';
import { buildWipeWorld, dumpAllTables, type WipeWorld } from './wipe.fixture';

describe('WP6.2 mock:wipe CLI script', () => {
  let world: WipeWorld;

  beforeAll(async () => {
    world = await buildWipeWorld();
  }, 120_000);

  afterAll(async () => {
    await world.rig.app.close();
  });

  it('prints per-table counts matching planWipe on --dry-run and leaves DB unchanged', () => {
    const before = dumpAllTables(world.h);
    const expected = planWipe(world.h, { places: false });
    const lines: string[] = [];

    const code = main(['--dry-run'], { h: world.h, out: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(dumpAllTables(world.h)).toEqual(before);

    const joined = lines.join('\n');
    expect(joined).toContain('(dry run — nothing deleted)');
    expect(joined).toContain('MOCK_WORLD=off');

    for (const [table, count] of Object.entries(expected.tables)) {
      expect(lines).toContain(`${table}  ${count}`);
    }
    expect(lines).toContain(`total  ${expected.total}`);
  }, 60_000);

  it('refuses to delete without --yes and leaves DB unchanged', () => {
    const before = dumpAllTables(world.h);
    const lines: string[] = [];

    const code = main([], { h: world.h, out: (line) => lines.push(line) });

    expect(code).toBe(1);
    expect(dumpAllTables(world.h)).toEqual(before);
    expect(lines.join('\n')).toContain('--yes');
  }, 60_000);
});
