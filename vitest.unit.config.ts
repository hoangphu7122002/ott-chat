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
      'tools/keepalive/tests/unit/**/*.test.ts',
      'tools/backup/tests/unit/**/*.test.ts',
      'tools/api-server/tests/unit/**/*.test.ts',

      // Issue #24, closed in release #7. `clients/web` had its own config that
      // nothing ran, and its `include` reached only `clients/web/tests/**` —
      // so every test written beside the code it tests, under `src/`, was
      // unenforced. Two releases in a row shipped tests here that no gate
      // could fail on. Both globs are listed: the split between them is a
      // convention, not a rule, and a glob that covers only half of it is how
      // this happened the first time.
      'clients/web/tests/**/*.test.ts',
      'clients/web/src/**/*.test.ts',

      // The admin app (release #13, A1): same two globs, same reason.
      'clients/admin/tests/**/*.test.ts',
      'clients/admin/src/**/*.test.ts',

      // The design tokens both clients import (`clients/theme/tokens.css`): the
      // contrast of every colour pair in both themes is measured here.
      'clients/theme/tests/**/*.test.ts',
    ],
    // `@web/modules/auth` builds its Supabase client at module load from
    // `getConfig()`, which throws without these. A real clone reads them from
    // `clients/web/.env.local` (gitignored); a CI run has none, so importing
    // that module in a test would throw before the test body ran. Fake and
    // non-secret on purpose.
    exclude: ['**/node_modules/**', 'platform/tests/integration/**'],
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
