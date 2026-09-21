import { defineConfig } from 'vitest/config';

/** No Docker, no AWS, no network. Must stay fast enough to run on save. */
export default defineConfig({
  test: {
    name: 'unit',
    include: ['shared/*/tests/**/*.test.ts', 'services/*/tests/unit/**/*.test.ts'],
  },
});
