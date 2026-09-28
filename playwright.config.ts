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
/**
 * ### The language the browser gate runs in (T22)
 *
 * 34 spec files select elements by their **English** accessible name — `Send`,
 * `Add reaction`, `Sign out`, `/sign in/i`, `complementary`/"Conversations".
 * The app is now bilingual and picks its first language from
 * `navigator.language` (`shared/i18n/locale.ts`), defaulting to Vietnamese. So
 * the suite has to say which language it is testing, once, out loud.
 *
 * It is pinned here rather than in a fixture, in **two** places, because
 * Playwright has two kinds of browser context and only one of them reads
 * `use.locale`:
 *
 * - `use.locale` covers every context the `page`/`context` fixtures build —
 *   the large majority — and a single file can override it with
 *   `test.use({ locale: 'vi-VN' })`.
 * - `launchOptions.args: ['--lang=…']` covers the eighteen call sites that do
 *   their own `browser.newContext()` (two independent users in one test).
 *   Those ignore `use.locale` entirely and would otherwise inherit **the
 *   developer's machine locale** — green on this laptop, red on a Vietnamese
 *   one, which is exactly the kind of implicit dependency this repo writes
 *   down. Measured, not assumed: with `--lang=en-US`, a bare `newContext()`
 *   reports `navigator.language === 'en-US'`, and a context created with
 *   `{ locale: 'vi-VN' }` still reports `vi-VN`. The per-context option wins.
 *
 * `E2E_LOCALE` flips the whole suite to the other language for a one-off run.
 * Vietnamese coverage is not left to that: `tests/e2e/i18n.spec.ts` pins
 * `vi-VN` per file and runs on every `pnpm test:e2e`.
 */
const E2E_LANGUAGE = process.env.E2E_LOCALE ?? 'en-US';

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
    locale: E2E_LANGUAGE,
    // `localhost`, not `127.0.0.1`: Vite's dev server binds `::1` only on a
    // machine with IPv6 loopback preferred, and a literal IPv4 address there
    // is a connection refused a `webServer` block would have hidden.
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173',
    trace: 'on-first-retry',
    launchOptions: { args: [`--lang=${E2E_LANGUAGE}`] },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
