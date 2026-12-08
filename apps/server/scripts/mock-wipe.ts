import { openDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';
import { planWipe, runWipe } from '../src/mock/wipe';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const places = args.has('--places');

try {
  const path = resolveDbPath();
  const handle = openDb(path);
  try {
    const result = dryRun ? planWipe(handle, { places }) : runWipe(handle, { places });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    handle.close();
  }
} catch (error) {
  console.error(`mock:wipe failed: ${(error as Error).message}`);
  process.exit(1);
}
