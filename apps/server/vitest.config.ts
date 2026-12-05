import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/server',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The SSE integration tests wait on real sockets and reconnects.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
