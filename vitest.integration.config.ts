import { defineConfig } from 'vitest/config';

/** Needs `make dev-up`: real Supabase and LocalStack. */
export default defineConfig({
  test: {
    name: 'integration',
    include: ['services/*/tests/integration/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Tests isolate by creating their own data with random ids (D-90), so they
    // may run in parallel. No test may count whole tables.
    fileParallelism: true,
    passWithNoTests: true,
  },
});
