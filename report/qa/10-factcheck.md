# Fact-check, chapter 10 (testing and quality)

Counts were produced on 2026-11-18 in /Users/hoangphu/Downloads/ott-chat by `report/scripts/ch10_extract.py` (csv: `report/scripts/data/ch10-tests.csv`). Figures: `report/scripts/ch10_figs.py`.

| Claim | Source |
|---|---|
| Unit: 1,964 passed, 0 failed, 246 files, about 20 s wall, per package 97, 705, 9, 92, 103, 131, 533, 178, 27, 37, 47, 5 | `npx vitest run --config vitest.unit.config.ts --reporter=json` (run); csv |
| Integration: 306 tests in 45 files (chat 176, analytics 44, identity 36, ai 18, notification 13, realtime 9, moderation 5, platform 5), listed not run | `npx vitest list --config vitest.integration.config.ts --json`; csv |
| Browser: 18 tests in 7 files by default; 278 tests in 102 files with `E2E_QA=1` (260 in 95 files under qa/); `@smoke` 1 test | `npx playwright test --list` (with `E2E_QA=1 QA_ALLOW_DEFAULT_DB=1` for the qa listing; no test executed); `--grep @smoke` |
| Swift: 413 `@Test` in 33 files, counted | `grep -rhoE '@Test\b' clients/macos/Tests`; not run |
| 6 smoke scripts, 817 lines | `ls scripts/smoke-*.sh`, `wc -l` |
| D-89 to D-92: one Playwright suite two targets, random ids, no coverage percentage, every use case has a test | `docs/ADR/ADR-005-testing.md` |
| 71 application files, 9 not named by any test (6 in chat); crude name search | script in the session: for each `services/*/internal/application/*.ts` except ports/index, search the service's tests; audit finding 10 lists the same six chat files |
| 63 percent in web (705) and chat (533): 1,238 / 1,964 | csv |
| kernel one test file (9 tests) | csv; audit finding 5 |
| Playwright pins English in two places; evaluator suite refuses a shared default database; runs with `make test-e2e-qa`; written by agents that never saw the code | `playwright.config.ts`; `tests/e2e/qa/groups-support.ts`; `Makefile` |
| Pre-push hook: make lint + make test-unit | `.githooks/pre-push` |
| Architecture rules proved live by a violation; they had silently stopped twice | `scripts/verify-arch-rules.sh`; comment in `.github/workflows/pull-request.yml` |
| PR workflow runs lint, verify-arch, unit, integration, supply-chain, plan; no Playwright | `.github/workflows/pull-request.yml` |
| Medians 447 s (41 runs) and 66 s (19 runs) | `gh run list` startedAt/updatedAt of successful runs |
| CI skips smoke and the alarm watch | see `09-factcheck.md` (two run logs) |
| F-15 (8 s no frame), F-16 (11 defects, 15 assertions, curl not subject to CORS, finders), F-19 (6 vs 3), ticket #32 | `docs/ops/servant-findings.md`; `terraform/live/dev/event-bus.tf` comment |
| 132 tests no gate ran (issue #24), config globs | `docs/roadmap.md` section 1 row 9; comment in `vitest.unit.config.ts` |
| QA 2026-11-17: 44 rows, 33 pass / 3 partial / 4 fail / 4 unchecked (rows counted by script: 33, 3, 4, 4) | `/Users/hoangphu/Downloads/ott-chat-qa-report-2026-11-17.html` (text extracted to scratchpad) |
| Failures FR-3.1, FR-4.1, FR-3.3, NFR-1; partial FR-1.6, FR-3.7, FR-6.2/6.4/6.6; unchecked FR-3.4/3.5, FR-3.8, FR-6.7, FR-10 | same report, requirement table |
| BUG-1 cause and fix d256834; BUG-2 6ff70eb with `send-queue.test.ts` (84 lines); BUG-5 a4a6b6d; BUG-4 54bb684; BUG-3 not a code defect | `git show` of the four commits; QA report |
| @smoke reloads the page before reading (why BUG-1 passed) | QA report, BUG-1 "Anh huong" paragraph; `tests/e2e/chat-flow.spec.ts` (member opens the conversation with `goto`) |
| No test for receiving a message without reload on main | not found in `tests/e2e` (grep for socket/realtime specs outside qa/ shows none tagged smoke) |
| QA run 2026-11-18: pass, fail, blocked lists and NFR-1 wording | `report/qa/qa-run-2026-11-18.md` (development session ott-chat-39, measured) |
| No load test on main | `grep -rl k6` finds only a vendored bundle |
| Team member tested (not named) | QA report header; name left out on purpose |

## Open points
- Integration and browser suites were listed, not run (need Docker and a local stack). The chapter states this as a limit.
- The 2026-11-18 re-run covers the stack after the fixes; the four gaps are said to be fixed on a branch, not on main. Not verified by us.
- Who found issue #24 and how is not recorded in the files read; the table says "Release 7 (issue #24)".
- The QA report contains a personal mailbox address used for a test account; it is not copied.

## Refresh 2026-11-18 (main = 7512db1)

| Claim | Source | Result |
|---|---|---|
| Unit: 3,141 passed, 0 failed, 343 files, 341 load; 2 fail to load (zod in services/media sqs main.test.ts, postgres in tools/backup dump.test.ts: missing deps in the worktree); about 15 s | `npx vitest run --config vitest.unit.config.ts --reporter=json` in the worktree; `scripts/ch10_extract.py` (OTT_REPO set); csv rewritten | run |
| Per package: admin 235, theme 117, web 1,162, kernel 22 (2 files), platform 100, ai 103, analytics 165, chat 824, identity 227, media 17, moderation 27, notification 49, realtime 60, backup 28, keepalive 5; web+chat = 1,986 = 63 % | csv | run |
| Integration: 432 tests in 59 files (chat 254, analytics 64, identity 53, ai 18, notification 18, realtime 9, platform 6, moderation 5, media 5), listed not run | `vitest list --config vitest.integration.config.ts --json` | listed |
| Playwright default 95 tests in 18 files; with E2E_QA 355 tests in 113 files (qa 260 in 95); @smoke 1 | `playwright test --list` | listed; 113 = spec files |
| Swift 413 @Test in 33 files | grep | counted, not rerun |
| D-92 crude check: 93 application files, 11 not named (chat 7, ai, analytics, identity, realtime 1 each); 82 of 93 | script in session over services/*/internal/application vs services/*/tests | counted; method differs slightly from first count (62 of 71) |
| call-machine 36 tests | refresh-facts.md section 3 | not recounted by us |
| Rate-limit tests exist: kernel/tests/rate-limit.test.ts, chat/identity rate-counter integration tests, rate-rules and rate-limited unit tests, web rate-limit.test.ts | find | ok |
| No Playwright in workflows; AGENTS.md says Actions dormant; latest runs green 2026-11-18 | .github/workflows grep; refresh-facts.md section 7 | ok |
| Medians 447 s, 66 s | first count, not refreshed | dated |
| Four QA gaps fixed on main (read frame, one socket, presence, 3 s typing) | refresh-facts.md section 3 (df0269a, 80b35cf, 5f7a03e, 6e3eb20, 535e566, 6d8e828) | fixed in code; not re-run live |
| AI executor 2 retries, generic chat error; not re-tested | refresh-facts.md section 4 | ok |
| Restore drill manual monthly, RTO not measured; calls fakes only; D-148 throttling not exercised live | D-151, D-153, D-148 | ok |
| No load test | `ls tests/load` absent | ok |

Figures regenerated: pyramid, units, gates, qa (titles without "N ·" prefix).
