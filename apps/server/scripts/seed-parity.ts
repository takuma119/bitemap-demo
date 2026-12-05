import { resetDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  resetDb(path, { seed: 'parity' });
  console.log(`seeded parity data into ${path}`);
} catch (error) {
  console.error(`seed:parity failed: ${(error as Error).message}`);
  process.exit(1);
}
