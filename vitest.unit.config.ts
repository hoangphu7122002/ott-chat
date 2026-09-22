import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/** No Docker, no AWS, no network. Must stay fast enough to run on save. */
export default defineConfig({
  // Resolves the @domain / @application / @adapters aliases each service declares.
  plugins: [tsconfigPaths()],
  test: {
    name: 'unit',
    include: [
      'kernel/tests/**/*.test.ts',
      'platform/tests/**/*.test.ts',
      'services/*/tests/unit/**/*.test.ts',
    ],
  },
});
