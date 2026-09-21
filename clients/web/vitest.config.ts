import { defineConfig } from 'vitest/config';

/**
 * Scoped to @ott/web. Not wired into the root `vitest.unit.config.ts` (that file is
 * off limits for this ticket — see clients/web/tests/README.md) so this does not run
 * as part of `make ci`. Run it directly with:
 *   pnpm exec vitest run --config clients/web/vitest.config.ts
 */
export default defineConfig({
  test: {
    name: 'web',
    // No jsdom dependency is installed (clients/web/package.json is off limits for
    // this ticket), so logic here is tested against injected fakes rather than a
    // simulated DOM — see LocalStorageTokenStorage's constructor.
    include: ['clients/web/tests/**/*.test.ts'],
  },
});
