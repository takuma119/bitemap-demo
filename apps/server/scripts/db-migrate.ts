import { migrateDb, openDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  const handle = openDb(path);
  try {
    migrateDb(handle);
  } finally {
    handle.close();
  }
  console.log(`migrated ${path}`);
} catch (error) {
  console.error(`db:migrate failed: ${(error as Error).message}`);
  process.exit(1);
}
