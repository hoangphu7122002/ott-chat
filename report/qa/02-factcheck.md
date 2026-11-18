# Fact-check, chapter 2 (claim -> source)

| Claim | Source |
|---|---|
| Characteristics = success criteria, orthogonal to functionality | docs/course/ch1-foundations.md section 1.2 (Richards and Ford) |
| Explicit/implicit and operational/structural/cross-cutting grouping | Richards and Ford chapter 4-5, from memory; verify against the book before submission |
| requirements.md v1.0 2026-09-21, v1.2 2026-11-10; what v1.0 changed; v1.1 only C-6 | docs/requirements.md section 10 |
| Actors A1-A5; UC-01 primary, "axis of every architectural decision" | requirements.md sections 1.2, 6, 7 |
| Counts 55 FR (35/17/3), per group M/S/C | python count of requirements.md section 2 tables: FR-1 7/2/0, FR-2 6/1/0, FR-3 5/2/1, FR-4 3/1/0, FR-5 6/2/1, FR-6 4/3/0, FR-7 0/2/0, FR-8 1/1/1, FR-9 2/1/0, FR-10 1/2/0 |
| 31 of 35 Must in FR-1..6; FR-7..10 = 11 requirements, 4 Must (FR-8.1, 9.1, 9.3, 10.1) | same count |
| Out-of-scope list | requirements.md section 1.3 |
| Native Swift app exists though 1.3 excludes it | clients/macos (174 Swift files); docs/plan/release-15-macos-app.md; docs/2026-11-15/README.md section 1 row "Desktop and Mobile Packaging" |
| Table ASR: each FR -> decision | requirements.md FR rows; decisions.md D-49, D-48, D-08, D-07, D-50, D-117, D-53, D-56, D-46, D-116, D-115, D-19, D-142 |
| NFR-1 4.2 s measured, vision F16, dated 2026-10-30 | docs/plan/architecture-vision.md header, F16, section 2 (run not attached) |
| 55-80 ms warm, 150 ms cold start | docs/decisions.md D-69 (design-time figures) |
| NFR-2 no measurement | grep of docs/ for a 500 ms measurement found none (not exhaustive) |
| NFR-3 ECS break-even about 3,000 connections; no load test in repo | decisions.md D-02; `git ls-files | grep -iE 'k6|load'` returns only upload files; vision Stage 0.5 |
| NFR-4 seq GENERATED ALWAYS AS IDENTITY; BUG-2 fix 6ff70eb | docs/2026-11-15/01-module-views.md section 4; git log |
| NFR-5 PK (event_id, handler); audit rule 9 | platform baseline migration (via 01-module-views section 4); docs/reference/architecture-audit-2026-10.md section 1 |
| NFR-9 Postgres role per schema superseded | decisions.md D-100 |
| NFR-10 analytics tables without deleted_at | architecture-audit finding 1; 01-module-views section 4 |
| NFR-12 alias per function | D-114; 03-allocation-views section 1 |
| NFR-14 logger carries traceId; no X-Ray | platform/src/logger.ts line 54; `grep tracing_config terraform` empty |
| NFR-15 maxReceiveCount 3, 14 days, byQueue, alarm; no alarm action | 02-component-and-connector-views section 2.3; vision F7 |
| NFR-16 expected 0.10-1.00 USD/month | docs/architecture.md section 4 (dated 2026-09-21, an estimate) |
| NFR-17 oasdiff absent | `grep -rIl oasdiff` outside docs/ finds nothing; D-28 deferred |
| NFR-18 CORS native shells, https://localhost | D-127; 02 doc section 2.1 |
| NFR-20 superseded by D-68 | decisions.md D-68; AGENTS.md rule 14 |
| Cost ranking: ECS about 102 USD/mo (D-02), NAT 43 USD/mo (D-42) | decisions.md (estimates) |
| D-69 free means only for cold start | decisions.md D-69 |
| Hard rules 9, 11, 12 | AGENTS.md |
| Lecturer has not confirmed characteristics (open question 6) | docs/roadmap.md section 2 row 6, answer "(none yet)" |
| Survives an AZ not a region; Supabase single instance, no failover | docs/plan/architecture-vision.md section 0 items 1 |
| WAF deferred (D-45) | decisions.md D-45 |
| 4 hops, 2 queues, 1 cold start; D-116 race 3.5 s vs 4.0 s | vision F16 and section on Stage 2; decisions.md D-116 |
| QA BUG-3 6-10 s first load | QA report BUG-3 |
| Rating table evidence | 03-allocation-views sections 1-2 (rollback window 10 min, smoke test); architecture.md section 3 (four cloud-only surfaces); other rows as above. Ratings are our judgement |
| Figure 1 data | counts above; figure 4 data D-69, vision F16, QA BUG-3 |

## Refresh 2026-11-18 (main 7512db1)

| Claim now in the chapter | Source |
|---|---|
| 75 FR: FR-1 12 (7/5/0), FR-2 8 (6/1/1), FR-3 8 (5/2/1), FR-4 4 (3/1/0), FR-5 13 (6/2/5), FR-6 7 (4/3/0), FR-7 3 (0/2/1), FR-8 4 (1/1/2), FR-9 3 (2/1/0), FR-10 3 (1/2/0), FR-11 4 (2/1/1), FR-14 6 (1/4/0 + 1 Won't) | python count over docs/requirements.md section 2 (no FR-12, FR-13) |
| 31 of 38 Must in FR-1..6; added groups hold 23 requirements, 7 Must (8.1, 9.1, 9.3, 10.1, 11.1, 11.2, 14.4) | same count |
| 21 NFR; NFR-21 two layers, fails open, edge limits defined in code, not exercised live | docs/requirements.md section 3; D-148 (qa/refresh-facts.md section 3) |
| Change log out of order, duplicate versions 1.3 and 1.5 | docs/requirements.md section 10 |
| Section 1.3 now excludes group calls, screen sharing, closed-app ringing | docs/requirements.md section 1.3 |
| NFR-10 exceptions: erasure deletes (D-147), reaction withdraw, outbox and rate-counter prune | report/data/ch04-cross-schema.txt |
| Neon free hours used in 17 days under a one-minute poll | docs/decisions.md D-145 |
| Backup function defined in code, RPO at most 24 h, apply not verified | D-151; terraform/live/dev/backup.tf |
| NFR-1: no new measurement since 18 Nov; later commits not re-measured | qa/refresh-facts.md section 8 |
| Figures regenerated: fr-priorities, story-map, ranking (text), latency (new 18 Nov bar), ratings | report/scripts/ch02_figs.py |
