import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@bitemap/e2e',
    include: ['lib/**/*.test.ts'],
  },
});
