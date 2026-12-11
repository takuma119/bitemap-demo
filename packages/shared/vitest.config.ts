import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/shared',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
