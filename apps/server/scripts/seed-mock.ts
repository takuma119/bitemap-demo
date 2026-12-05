import { openDb, resetDb } from '../src/db/index';
import { resolveDbPath } from '../src/db/paths';

try {
  const path = resolveDbPath();
  const startedAt = performance.now();
  resetDb(path, { seed: 'mock' });

  const handle = openDb(path);
  let counts: { places: number; personas: number; visits: number };
  try {
    const count = (sql: string): number =>
      (handle.sqlite.prepare(sql).get() as { c: number } | undefined)?.c ?? 0;
    counts = {
      places: count('SELECT COUNT(*) AS c FROM places WHERE is_mock = 1'),
      personas: count('SELECT COUNT(*) AS c FROM mock_personas'),
      visits: count('SELECT COUNT(*) AS c FROM visits'),
    };
  } finally {
    handle.close();
  }
  const elapsed = performance.now() - startedAt;
  console.log(
    `seeded mock world into ${path} in ${elapsed.toFixed(0)} ms ` +
      `(places ${counts.places}, personas ${counts.personas}, visits ${counts.visits})`,
  );
} catch (error) {
  console.error(`seed:mock failed: ${(error as Error).message}`);
  process.exit(1);
}
