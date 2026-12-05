import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Read the workspace source in this checkout: a linked worktree's
      // node_modules point at the main checkout's copy of the package.
      '@bitemap/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    name: '@bitemap/server',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The SSE integration tests wait on real sockets and reconnects.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
