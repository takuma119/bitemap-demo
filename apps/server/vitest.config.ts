import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/server',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
