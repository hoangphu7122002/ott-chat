import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/** Needs `make dev-up`: real Supabase and LocalStack. */
export default defineConfig({
  // Resolves the @domain / @application / @adapters aliases each service declares.
  plugins: [tsconfigPaths()],
  test: {
    name: 'integration',
    include: ['services/*/tests/integration/**/*.test.ts', 'platform/tests/integration/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Tests isolate by creating their own data with random ids (D-90), so they
    // may run in parallel. No test may count whole tables.
    fileParallelism: true,
    passWithNoTests: true,
  },
});
