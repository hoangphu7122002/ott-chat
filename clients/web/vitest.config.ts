import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/**
 * Scoped to @ott/web, for running the web tests alone while working on them:
 *   pnpm exec vitest run --config clients/web/vitest.config.ts
 *
 * **`make ci` no longer depends on this file.** The root `vitest.unit.config.ts`
 * now globs `clients/web/{tests,src}/**\/*.test.ts` itself (issue #24, closed in
 * release #7): this config ran nowhere, and its `include` reached only `tests/`,
 * so every test written beside the code it tests went unenforced — 132 of them
 * by the time anyone counted. Keep the two `include` lists in step, or better,
 * prefer the root one and treat this as the fast local loop.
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
    include: ['clients/web/tests/**/*.test.ts', 'clients/web/src/**/*.test.ts'],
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
