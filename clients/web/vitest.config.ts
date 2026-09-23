import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/**
 * Scoped to @ott/web. Not wired into the root `vitest.unit.config.ts` (that file is
 * off limits for this ticket — see clients/web/tests/README.md) so this does not run
 * as part of `make ci`. Run it directly with:
 *   pnpm exec vitest run --config clients/web/vitest.config.ts
 */
export default defineConfig({
  // Resolves the @web/* alias (tsconfig.base.json) the same way vitest.unit.config.ts
  // does at the root — without it every test that imports via @web fails to load,
  // regardless of whether it exercises anything this ticket touched.
  plugins: [tsconfigPaths()],
  test: {
    name: 'web',
    // No jsdom dependency is installed (clients/web/package.json is off limits for
    // this ticket), so logic here is tested against injected fakes rather than a
    // simulated DOM — see LocalStorageTokenStorage's constructor.
    include: ['clients/web/tests/**/*.test.ts'],
    // `@web/modules/auth` builds its Supabase client at module load from `getConfig()`,
    // which throws without these — a real clone gets them from `clients/web/.env.local`
    // (gitignored), but a test run has none. Fake, non-secret values so importing that
    // module in a test does not throw before the test body runs.
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
