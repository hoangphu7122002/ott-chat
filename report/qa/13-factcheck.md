# Fact-check: chapter 13 (evaluation, limitations, future work), abstract, appendix

Checked 2026-11-18 against `main`.

| Claim | Source | Result |
|---|---|---|
| QA 2026-11-17: 33 pass, 3 partial, 4 fail, 4 unchecked (44 rows) | /Users/hoangphu/Downloads/ott-chat-qa-report-2026-11-17.html, requirement table header | ok |
| Five defects BUG-1 to BUG-5 and fix commits d256834, 6ff70eb, 54bb684, a4a6b6d | QA report; git log -5 on main | ok; BUG-3 accepted, not fixed |
| 2026-11-18 run: delivery 16 of 16, order, resend, admin data; 4 gaps; 2 blocked; NFR-1 570 to 600 ms, max 1.5 s | report/qa/qa-run-2026-11-18.md | ok; server time not isolated |
| Vision: delivery 4.2 s; D-116: retraction 3.5 s, delivery 4.0 s | docs/plan/architecture-vision.md section 0 and F16; docs/decisions.md D-116 | ok |
| Scorecard rows | docs/requirements.md NFR table plus the evidence column of the figure | each row's evidence is cited in ch 11/12/13 text; judgement is ours |
| NFR-8 seek untested | QA 2026-11-17 FR-5.3 "not tried seeking after 5 min" | ok |
| NFR-10 rollup tables lack deleted_at | architecture-audit-2026-10.md finding 1 | not re-checked |
| Tags v1.0.0 to v8.0.0 between 2026-09-25 and 09-27 | git tag with creatordate | ok |
| deploy-dev: 26 runs, 19 success, 7 failure, 2026-10-27 to 2026-11-17 | gh run list --workflow deploy-dev.yml --limit 100 (2026-11-18) | ok; only runs the API returned |
| GitHub Actions unavailable for billing for part of the project | AGENTS.md "How this project is developed" | ok |
| NFR-20 replaced by D-68 | docs/decisions.md D-68; AGENTS.md rule 14 | ok; requirements text stale |
| Instability by layer and kernel I = 0 % with 183 edges; platform 18 % | architecture-audit-2026-10.md section 2 | ok |
| Seven rules held | audit section 1 | ok |
| Audit findings in Table 13.1 | audit findings 1, 2, 9, 11 | ok |
| 52 requirement ids, 49 traced | audit finding 11 | ok |
| docs/architecture.md still shows ten functions and no domain | docs/architecture.md section 1 and D-98 | ok |
| Limitations L1 to L16 | each cites its source in the table; L2 no tests/load (ls tests: e2e only); L8 no schemaVersion in services or platform (grep) | ok |
| X-Ray not configured | grep tracing_config/xray terraform: none | ok |
| Alarms empty actions | terraform modules alarm_actions default; vision F7 | ok |
| Troubleshooting "four of five classes fail green" | .claude/skills/troubleshooting description | ok |
| Moderation consumer: 31 invocations, 0 successes, 7 messages parked | terraform/live/dev/event-bus.tf comment on moderation | ok |
| Smoke test reloads the page | QA report BUG-1 note | ok |
| D-49 and D-129 interaction | audit finding 9; AGENTS.md rule 12 | ok |
| D-48, D-41, D-07 judged right in use | decisions; our reading | our judgement |
| MAPPING performance rating 55 to 80 ms warm | docs/course/MAPPING.md section 7 | ok |
| Vision stages, costs, RTO 2 h, RPO 1 h, rejected active-active reasons | docs/plan/architecture-vision.md sections 0, 3.2, 4, 5, 9, 10, 11 | ok |
| Cognito plan: seven phases, uid claim, migrate-user trigger, three costs, open questions | docs/plan/cognito-migration.md sections 1, 3, 4, 6, 8 | ok |
| ECS stage design and triggers | architecture-vision.md sections 9, 10; compute-migration.md | ok |
| feat/ux-admin localStorage marks, not merged | git grep feat/ux-admin; git rev-list --count main..feat/ux-admin = 11 | ok |
| Abstract: seven services; one queue and DLQ per consumer; schema ownership; outbox | services/ listing; D-57; D-6; D-130 | ok |
| Appendix commands | Makefile targets (help comments); .claude/skills/getting-started, deploying; .nvmrc = 22 | ok; commands not executed |
| Glossary entries | GLOSSARY.md; D-numbers cited | ok |
| Decision index summaries | docs/decisions.md rows | ok; chapter column assumes the chapter plan of HANDOFF.md |

Chapter pointers in appendix C depend on the other chapters keeping their topics (ch4 data, ch5 flows, ch8 distributed, ch9 delivery).

## Refresh 2026-11-18 (main = 7512db1)

| Claim | Source | Result |
|---|---|---|
| Scorecard 20 rows: 7 met, 9 partial, 1 not met, 2 open, 1 changed (NFR-21 added, partial) | figure script; docs/requirements.md NFR-21 | our judgement |
| NFR-1 not re-measured | refresh-facts.md section 8 | ok |
| AGENTS.md CI dormant vs green runs | refresh-facts.md section 7 | ok; run counts (26, 19, 7) are the first count |
| architecture.md headline 7 services, 10 functions, 3 events; code 8, about 16, 11 | refresh-facts.md sections 1, 7 | ok |
| Limitations: L1..L15; four client gaps and the rate-limit item removed; L12 apply status unverified | refresh-facts.md section 5 | ok |
| Future work table: closed-app push E20, group calls parked (concurrency 10, ~600 frames), invite links, report by id, search, sessions, 2FA, polls (not planned), HA deferred, Object Lock/CRR, hourly backup, RTO, 429 alarm, calls real networks, doc drift, small UI items | refresh-facts.md section 5 | ok |
| Decisions D-144 to D-153 summarised in appendix | docs/decisions.md rows and sections | ok |
| Repo map: 8 services; media consumer only; 16 Lambdas = 4 HTTP + chat-ws + 7 consumers + 2 relays + keepalive + backup | refresh-facts.md section 1 | ok |
| make db-restore-drill exists | Makefile line 265 | ok |

Figures regenerated: scorecard (20 rows), qa, vision caption text, titles without prefix.
