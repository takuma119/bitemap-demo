import { resetDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  resetDb(path, { seed: 'mock' });
  console.log(`seeded mock world into ${path}`);
} catch (error) {
  console.error(`seed:mock failed: ${(error as Error).message}`);
  process.exit(1);
}
