import { defineConfig, devices } from '@playwright/test';

/**
 * One Playwright suite, two targets (ADR-005, D-89): `--grep @smoke` plus a
 * different `baseURL` is the whole mechanism for running the tagged subset
 * against a deployed environment after release — not a second tool. Every
 * other test runs in full, only ever locally, against the real stack.
 *
 * This is T5's ticket — "turn the mocks off" — so there is deliberately no
 * `webServer` entry here to start the app: a Playwright-managed server would
 * be free to start with `VITE_USE_MOCK_*` still on, which is exactly the
 * thing this suite exists to catch. The app must already be running against
 * real services before `make test-e2e`:
 *
 *   make dev-up && make env-local && make dev     # one terminal, left running
 *   make test-e2e                                  # another terminal
 *
 * `PLAYWRIGHT_BASE_URL` overrides the default so a smoke run against
 * `dev`/`prod` only ever needs that env var changed, never a test file.
 */
export default defineConfig({
  testDir: './tests/e2e',
  // tests/e2e/qa/ is the evaluator suite (one spec set per requirement area,
  // written by agents that never saw the code). It includes checks that can
  // only fail locally, like live push, so it runs on request only: `make test-e2e-qa`.
  testIgnore: process.env.E2E_QA ? [] : ['qa/**'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    // `localhost`, not `127.0.0.1`: Vite's dev server binds `::1` only on a
    // machine with IPv6 loopback preferred, and a literal IPv4 address there
    // is a connection refused a `webServer` block would have hidden.
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
