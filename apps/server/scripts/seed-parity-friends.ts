/**
 * The parity e2e world: `seed:parity` plus the WP3.5 friends rows (a suggested
 * second Mia and v5's 一起吃過 counts). The committed seed test keeps asserting
 * exactly kit.js's seven people, so this extra data has its own seed mode.
 */
import { resetDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  resetDb(path, { seed: 'parity-friends' });
  console.log(`seeded parity data (with friends) into ${path}`);
} catch (error) {
  console.error(`seed:parity-friends failed: ${(error as Error).message}`);
  process.exit(1);
}
