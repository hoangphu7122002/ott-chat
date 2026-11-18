# Fact-check, chapter 1 (claim -> source)

Facts read from /Users/hoangphu/Downloads/ott-chat at main 54bb684 (17 Nov 2026). Paths relative to that repo unless stated.

| Claim in the chapter | Source / command |
|---|---|
| Course MH_CO5185_LOP_1, HK1 2026-2027; group project 40 %, final exam 60 % | docs/course/README.md (header, Grading) |
| Brief items 1-8, technology only suggested, Java not mandatory (confirmed 2026-09-21) | docs/requirements.md section 0, section 9 |
| Original brief file not in repo | QA report cites "Detai2026.pdf"; no such file under the repo (ls) |
| Actors A1-A5; 5 content types; FR groups | docs/requirements.md sections 1.2, 2 |
| 55 FR (35 M, 17 S, 3 C), 20 NFR, 10 constraints, 15 use cases (UC-01..UC-15) | python count of the tables in docs/requirements.md sections 2-4, 6, 7 |
| FR group sizes 9, 7, 8, 4, 9, 7 (FR-1..6) = 44; FR-7..10 = 11 | same count |
| 7 services, 13 functions, 4 clients | docs/2026-11-15/README.md; docs/2026-11-15/03-allocation-views.md section 1; 12 lambda.ts under services/*/internal/entrypoints (find) + tools/keepalive |
| Table 1 file counts and lines | `git ls-files <dir> | grep -E '\.(ts|tsx)$' | grep -vE '\.test\.|/tests/'`; lines = `xargs cat | wc -l`; test files = `grep -E '\.test\.(ts|tsx)$|/tests/.*\.ts$'`. Swift files: `git ls-files clients/macos | grep -c '\.swift$'` = 174. kernel+platform = 5+20 files, 109+1070 lines, 1+13 test files |
| Chat = 10,147 of 20,968 backend lines (48 %) | sum of the seven service rows |
| Supabase, Neon, AI vendor are the outside systems | docs/2026-11-15/02-component-and-connector-views.md section 1 |
| Authentication Supabase (D-36), authorisation ours (FR-1.9, D-49) | docs/decisions.md D-36, D-49; requirements.md FR-1 intro |
| PostgreSQL (D-05), TypeScript (D-68), DynamoDB for connections (D-112) | docs/decisions.md |
| C4 notation | Brown, c4model.com (fetched 2026-11-18: levels context, container, component, code; author Simon Brown) |
| Course sources Richards and Ford, Martin (slide 8 ch. 1) | docs/course/README.md |
| Team of four; leader owns repo and review | docs/roadmap.md section 1 "Lead / Infra"; QA report: "4 thanh vien, Phu la nhom truong" (file /Users/hoangphu/Downloads/ott-chat-qa-report-2026-11-17.html) |
| Commits by identity 401/20/17/9 (447 non-merge); paths per author | `git log --no-merges --format=%ae --name-only`, e-mail addresses grouped by person (script in the session, not saved); first non-leader commit 2026-10-31 (cacphuong) |
| Roles of members 2-4 | commit subjects: member 2 FR-1 auth rules, docs(audit) #172, QA report author "Le Phuong Cac"; member 3 feat(ai) FR-10, docs(arch) 2026-11-15; member 4 "verified deploys", check-deploy-matrix, Gemini adapters. TODO names and IDs |
| Roadmap proposed split BE-1/BE-2/BE-3 | docs/roadmap.md "Suggested split" |
| Servant workflow, make ci gate, pre-push hook | AGENTS.md "How this project is developed"; docs/ops/servant.md |
| 168 of 555 commits cite an FR id; 190 cite a D-number | python over `git log --format=%B`, regex FR-\d+ and \bD-\d+ (commit-level, not line-level) |
| D-12 reversed by D-68 same day; D-15, D-31 by D-98 | docs/decisions.md section 4.1 and 4.4 rows |
| 7 ADRs | docs/ADR/README.md |
| QA: 44 rows = 33 pass, 3 partial, 4 fail, 4 unchecked; BUG-1..5 | QA report html (summary and "Lỗi phát hiện") |
| Fix commits d256834 (BUG-1), 6ff70eb (BUG-2), 54bb684 (BUG-4), a4a6b6d (BUG-5) | `git log` subjects (QA BUG-n in each subject) |
| Eight tags and dates | `git tag -l --format='%(refname:short) %(creatordate:short) %(subject)'` |
| Commits per ISO week 214/187/0/0/65/43/5/23/18 | `git log --format=%ad --date=format:%G-W%V | sort | uniq -c`; total 555 |
| Deploy to Dev 26 runs (19 success, 7 failure), 27 Oct to 17 Nov; per week 12/1/5/8 | `gh run list --workflow "Deploy to Dev" --limit 300 --json conclusion,createdAt` (all retained runs) |
| Check Pull Request 92 runs: 41 success, 49 failure, 2 cancelled | `gh run list --workflow "Check Pull Request" --limit 400` |
| AGENTS.md and allocation views still call workflows dormant | AGENTS.md "GitHub Actions is unavailable ..."; docs/2026-11-15/03-allocation-views.md section 2, CI/CD row |
| Dev is the only environment, prod never written | docs/decisions.md D-141 |
| Domains chat.phufamily.com, admin.chat.phufamily.com | terraform/live/dev/domain.tf |
| architecture.md shows 10 functions, 3 events; views show 13 and 7 | docs/architecture.md section 1; docs/2026-11-15/02 section 2.3 |

Open points: member names and IDs (TODO in text); GitHub Actions run list and hand-deploy log to attach to the appendix (TODO in text); the QA report is outside the repo.
Docs found stale (for the coordinator): AGENTS.md and docs/2026-11-15/03 say Actions are dormant, but runs exist from 2026-10-27.

## Refresh 2026-11-18 (main 7512db1; sources: qa/refresh-facts.md and commands below)

| Claim now in the chapter | Source / command |
|---|---|
| 8 services, about 16 functions (4 HTTP, 1 WS, 7 SQS, 2 outbox, keepalive, backup), 11 event types | `ls services`; 14 `lambda.ts` under services/*/internal/entrypoints + tools/keepalive + tools/backup; terraform/live/dev/event-bus.tf `consumers` (7); contract/events folders (chat 6, identity 5) |
| Table 1 file, line and test counts at 7512db1 | `git ls-files <dir> | grep -E '\.(ts|tsx)$' | grep -vE '\.test\.|/tests/'` (lines via xargs cat; tests = `\.test\.(ts|tsx)$|/tests/.*\.ts$`); chat 155/14,527/115, identity 66/3,893/40, analytics 44/3,246/33, ai 47/3,651/28, notification 16/832/17, moderation 9/523/8, realtime 17/921/14, media 6/230/5, kernel+platform 30/1,580/17, web 286/32,699/111, admin 75/7,255/29; macOS Swift 174 files |
| Requirements counts 75 FR (38 M, 25 S, 11 C, 1 W), 21 NFR, group sizes, 18 UC rows (UC-16 twice) | python count of `| FR-n.m |` rows and `**M/S/C**` in docs/requirements.md; `grep -c '^| UC-'` = 17 in section 7 plus UC-01 in section 6 |
| Trace table counts 20/12/13/7/23 | same count (FR-1+2, FR-3+4, FR-5, FR-6, FR-7..11+14) |
| 3,141 unit tests passed, 2 files failed to load (missing zod, postgres in that checkout) | qa/refresh-facts.md section 6 |
| 537 non-merge commits on origin/main | `git log origin/main --no-merges --oneline | wc -l` |
| Features merged 17 to 18 Nov; apply status of deletion, backup, calls, edge limits not verified | qa/refresh-facts.md sections 3 and 5 (D-144 to D-153) |
| Latest six workflow runs succeeded on 18 Nov | qa/refresh-facts.md section 7 |
| Kept as dated snapshots: git author table (447), 555 commits, 168 FR and 190 D citations, 26 deploy runs, QA 33/3/4/4, tags, commits per week | unchanged, dated 17 Nov (54bb684) |

Open: member names and IDs (TODO); Actions run list for the appendix (TODO).
