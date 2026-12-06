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
    // The SSE integration tests wait on real sockets and reconnects; the
    // oracle-heavy places pagination test can exceed 20 s under load.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
