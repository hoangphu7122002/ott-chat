# Fact-check: chapter 12 (clients and UX)

Checked 2026-11-18 against `main` (git branch main in /Users/hoangphu/Downloads/ott-chat; none of the ux branches is merged: `git rev-list --count main..<branch>` gave 10 to 13 commits ahead for each).

| Claim | Source | Result |
|---|---|---|
| Web client React 19, Vite, Tailwind 4, TanStack Query and Router, Zustand, IndexedDB (idb) | clients/web/package.json | ok |
| Admin console is a separate app on its own CloudFront | docs/decisions.md D-125; docs/plan/release-13-web-admin.md | ok |
| Android: Capacitor shell, bundled bundle, no server.url, appId vn.phufamily.ottchat, androidScheme https | clients/mobile/capacitor.config.ts; README | ok |
| Android minSdk 24, targetSdk 36 | clients/mobile/android/variables.gradle | ok |
| macOS app SwiftUI, SwiftPM, OttApp and OttAdmin | clients/macos/README.md; Sources listing | ok; internals not described |
| No direct DB call in clients | architecture-audit-2026-10.md section 1 | ok |
| Web and admin same-origin, no CORS; Android origin https://localhost allow-listed | D-96, D-98, D-127 (amendment) | ok |
| Types imported from contract/, not generated | D-68; AGENTS.md rule 14 | ok |
| ADR-007: three client-only rules; model/ pure functions; merge decides the list | docs/ADR/ADR-007 sections 1, 2; clients/web/src/modules/chat/model/merge.ts | ok |
| Eight routes | clients/web/src/routes/router.tsx (/, /c/:id, /c/:id/info, /profile, /contacts, /statistics, /statistics/me redirect, /u/:id, /friend-requests) | ok; the redirect counted as a route |
| Mock and real service adapter | clients/web/src/api/serviceAdapter.ts; *.mock.ts, *.real.ts files | ok |
| IndexedDB per user, only sent messages, wiped on sign-out | clients/web/src/shared/storage/clientStorage.ts | ok |
| 22,298 lines web, 3,715 lines admin; 75 and 15 test files | wc -l over non-test .ts/.tsx, and find *.test.ts* (our count, 2026-11-18) | ok |
| Sign-in: password, email code, Google (school accounts), reset | clients/web/.../SignInPage.tsx modes; docs/ops/auth-providers.md; QA 2026-11-17 | ok |
| Five content types, retract, search, gallery, group tools | QA 2026-11-17 table; components under modules/chat | ok |
| Statistics: own figures only, 7/30/90 days | D-124; QA FR-6.1 | ok |
| AI consent dialog; results in memory only, cleared on sign-out | D-142, D-143; AiConsentDialog.tsx; aiResultsStore | ok |
| Queue sends one message at a time per conversation | clients/web/src/modules/chat/model/send-queue.ts; useSendMessage.ts | ok |
| QA BUG-2: five messages shown 4,1,2,3,5, 2 of 2 runs; fix commit 6ff70eb; 2026-11-18 order kept | QA report 2026-11-17; git log; qa-run-2026-11-18.md | ok |
| Send is POST /conversations/:id/messages | chatService.real.ts line 64-65 | ok |
| Reconnect backoff 0.5 s doubling to 30 s | chatSocket.ts backoffDelayMs | ok |
| BUG-1 cause and fix d256834; smoke reloads the page | QA report 2026-11-17 BUG-1 | ok |
| 16 of 16 live messages; four gaps; two blocked | report/qa/qa-run-2026-11-18.md | ok |
| Breakpoint 768 px token; panes: 46 uses, default prefixes 8 | clients/web/src/styles/index.css line 181; grep counts 2026-11-18 | ok |
| No horizontal scroll at 390, 767, 768, 1440 | docs/ui-redesign/EVAL.md section 1 (written before merge of main into that branch) | ok, dated; QA 11-17 passed shell-sign-in.spec at 390 and 1440 |
| Tokens in @theme, WCAG AA claim, line height 1.6, light only | clients/web/src/styles/index.css comments | ok; contrast not measured by us |
| Default Vietnamese; navigator.language wins | clients/web/src/shared/i18n/locale.ts | ok |
| Admin gate GET /admin/me, three outcomes | clients/admin/src/App.tsx | ok |
| Four tabs: Dashboard, Users, Accounts, Moderation | clients/admin/src/layouts/AdminLayout.tsx | ok |
| Lock/unlock, 409 for self or admin; moderation log | D-126; release-14 plan | ok |
| Moderation read-only on main; approve/reject in localStorage on feat/ux-admin only | git grep localStorage feat/ux-admin (useReviews.ts); git grep approve|reject main: none | ok |
| K2 platform seams: Preferences token store, back rule, status bar, deep links | clients/web/src/shared/platform/*.ts | ok |
| Debug APK exists | report/HANDOFF.md | not re-checked on disk |
| Emulator run | none | \todo in text |
| Table 12.1 rows | QA 2026-11-17, QA 2026-11-18 | ok |

Planned figures (todofig): web 1440 px screenshot, web 390 px, Android emulator. No screenshot is tracked in git (`git ls-files` shows no png or jpg outside Android resources).
Open \todo: emulator run of the APK.

## Refresh 2026-11-18 (main = 7512db1)

| Claim | Source | Result |
|---|---|---|
| web src about 32,600 lines, admin about 7,200 (ts+tsx, non-test, non-.d.ts); 106 and 29 test files | wc/find 2026-11-18 | measured; first count method may differ |
| About ten routes in router.tsx (home, conversation, info, profile, contacts, contacts/requests, person, friend-requests, statistics, statistics/me redirect) | clients/web/src/routes/router.tsx | counted |
| Theme tokens in clients/theme (tokens.css, preference.ts, theme-init.js); light/dark/system, density; contrast test | files read | ok; motion setting from refresh-facts only |
| Responsive phone/tablet/desktop suites, 44 px, tables to cards under 1,024 px | refresh-facts.md section 3 | ok, not re-read |
| Reply, forward, pin, edit 15 min, mention, pin/mute conversation, read receipts, presence, typing 3 s | refresh-facts.md section 3 | ok |
| Calls UI: state machine 36 tests, fake RTC, status probe, call screen | clients/web/src/modules/calls listing; refresh-facts.md | ok |
| Admin: four tabs still; dashboard tiles/sections/merged membership chart/empty states; D-150 stats; D-152 review (reasons, only wrongRetraction restores, audit, batch, shortcuts, undo) | AdminLayout.tsx SECTIONS; refresh-facts.md | ok |
| Delete-account dialog on profile page | web/src/modules/profile/components/DeleteAccountDialog.tsx | ok |
| Table 12.1 rows updated; fixes not re-run live | refresh-facts.md | stated |

Kept: 3 \todofig placeholders and the emulator \todo. Figures regenerated: web map (sign-in text, ten routes), admin map.
