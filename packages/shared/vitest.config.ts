import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/shared',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Oracle-heavy committed geo tests run 5-9 s under load.
    testTimeout: 30_000,
  },
});
