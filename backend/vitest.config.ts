import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    globalSetup: ['tests/globalSetup.ts'],
    setupFiles: ['tests/env.ts'],
    fileParallelism: false,          // tests share one real PostgreSQL database
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
