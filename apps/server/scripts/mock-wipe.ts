import { pathToFileURL } from 'node:url';

import { openDb, type DbHandle } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';
import { planWipe, runWipe, type WipePlan } from '../src/mock/wipe';

export interface MockWipeCliDeps {
  h?: DbHandle;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

function printPlan(plan: WipePlan, write: (line: string) => void): void {
  const entries = Object.entries(plan.tables).sort(([a], [b]) => a.localeCompare(b));
  for (const [table, count] of entries) {
    write(`${table}  ${count}`);
  }
  write(`total  ${plan.total}`);
}

export function main(argv: string[], deps: MockWipeCliDeps = {}): number {
  const args = new Set(argv);
  const dryRun = args.has('--dry-run');
  const places = args.has('--places');
  const yes = args.has('--yes');
  const write = deps.out ?? ((line: string) => console.log(line));
  const writeErr = deps.err ?? ((line: string) => console.error(line));

  const owned = deps.h === undefined;
  let handle: DbHandle | undefined = deps.h;
  try {
    if (handle === undefined) {
      handle = openDb(resolveDbPath());
    }

    write(
      'Warning: ensure the server is stopped or running with MOCK_WORLD=off, otherwise the mock driver will recreate persona activity.',
    );

    if (dryRun) {
      const plan = planWipe(handle, { places });
      printPlan(plan, write);
      write('(dry run — nothing deleted)');
      return 0;
    }

    if (!yes) {
      const plan = planWipe(handle, { places });
      printPlan(plan, write);
      write('Refusing to wipe without --yes. Re-run with --yes to confirm deletion.');
      return 1;
    }

    const result = runWipe(handle, { places });
    printPlan(result, write);
    return 0;
  } catch (error) {
    writeErr(`mock:wipe failed: ${(error as Error).message}`);
    return 1;
  } finally {
    if (owned && handle !== undefined) {
      handle.close();
    }
  }
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const code = main(process.argv.slice(2));
  process.exit(code);
}
