import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/shared',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Oracle-heavy committed tests (geo, hours) each get a full core; running
    // them in parallel made the 25 s hours oracle exceed its explicit timeout
    // on a shared machine.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
