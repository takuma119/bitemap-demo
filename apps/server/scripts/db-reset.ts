import { resetDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  resetDb(path, { seed: 'base' });
  console.log(`reset ${path}`);
} catch (error) {
  console.error(`db:reset failed: ${(error as Error).message}`);
  process.exit(1);
}
