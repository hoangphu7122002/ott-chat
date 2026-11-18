# Fact-check, chapter 3 (claim -> source)

| Claim | Source |
|---|---|
| Style vs pattern; monolithic vs distributed | docs/course/ch4-architecture-styles.md sections 4.1-4.2 |
| D-01 quote ("not for fault isolation ...") | docs/decisions.md D-01 |
| Service-based typically 4 to 12 services; chapters 13 and 17 | Richards and Ford, from memory; verify in the book |
| Broker topology of event-driven | Richards and Ford chapter 14, from memory; verify |
| Seven services; 13 functions = 4 HTTP, 1 WS, 5 SQS, 3 scheduled | docs/2026-11-15/03-allocation-views.md section 1; 12 lambda.ts files (find) + tools/keepalive |
| D-06, D-100 one shared DB; D-129 chat and analytics to Neon; identity, notification, ai stay on Supabase | decisions.md D-06, D-100, D-129; 2026-11-15/README.md section 1 "Database Topology" |
| D-129 quantum remark | decisions.md D-129 "Why" |
| Tier 1 moderation policy imported from contract; chat->ai (D-143); moderation->chat (D-115) | D-116; 02 doc section 2.4 |
| Four dimensions; first and second law | docs/course/ch1-foundations.md sections 1.2, "two Laws" |
| 20 hard rules; rules 5, 6, 12 | AGENTS.md |
| Four design principles | docs/course/MAPPING.md section 1 |
| Table of dependency rules | docs/2026-11-15/01-module-views.md section 2; .dependency-cruiser.cjs (named there) |
| make lint-arch-verify proves rules still reject | AGENTS.md "Working", `make lint-arch-verify` line |
| Audit finding 4 (grep passes under zsh) | docs/reference/architecture-audit-2026-10.md finding 4 |
| Views Bass/Clements: module, C&C, allocation; per-service suites | docs/2026-11-15/README.md sections 1, 6 |
| Workspace content, kernel 5 files, platform | 01-module-views section 1; `git ls-files kernel | grep -c .ts` |
| Layers in a service | 01-module-views section 1 "Standard Service Anatomy"; ADR-001 |
| Instability numbers, kernel Ca 183, platform 18 % | architecture-audit-2026-10.md section 2; 01-module-views section 2 |
| Container view content; routes; origin secret | 02-component-and-connector-views sections 1-2; D-99 |
| WS client sends only heartbeat and typing; frames list; 410 Gone | 02 doc section 2.2; MAPPING section 4 (reconnect) |
| SNS raw delivery, 5 queues, idempotency SQL, DLQ | 02 doc section 2.3; D-56, D-57 |
| Event matrix | 02 doc section 2.3 table |
| MessageRetracted not emitted on main | 02 doc section 2.3 note; `grep MessageRetracted services` returned no match |
| Deployment, 2 CloudFront, 3 buckets, no VPC, Neon 5-min scale to zero | 03-allocation-views section 1 |
| Deploy: esbuild zip arm64, alias, smoke, 10-minute rollback | 03-allocation-views section 2 table |
| Keepalive daily because Supabase pauses after 7 days | D-39; 03 doc |
| Table of decisions | decisions.md D-02, D-42, D-68, D-12, D-69, D-07, D-48, D-36, D-37, D-129, D-130, D-104, D-105, D-100, D-43, D-99, D-45, D-70, D-114, D-115, D-142, D-143, D-01; 2026-11-15/README.md section 4 |
| ~150 ms cold start vs ~15 ms Go | D-69, ADR-002 summary in 2026-11-15/README.md section 4 |
| D-116 retraction 3.5 s vs delivery 4.0 s | decisions.md D-116 |
| JWT in WebSocket query string | QA report note under BUG-1; architecture-vision F6 |
| D-115 asks revisit at second call; D-143 added chat->ai; no revisit record found | decisions.md D-115 "What this is not"; D-143; (search not exhaustive) |
| Drift table rows | architecture.md sec 1, 1.2; decisions.md D-04, D-06; requirements.md FR-7.2 (MessageRetracted); ADR-006 vs 2026-11-15/README.md section 1; AGENTS.md vs `gh run list` (see 01-factcheck) |

Open points: the claim about the book's service-based range (4 to 12) and chapter numbers must be checked against the book.

## Refresh 2026-11-18 (main 7512db1)

| Claim now in the chapter | Source |
|---|---|
| 8 services; media has no HTTP function and no contract folder | `ls services/media`; services/media/internal/entrypoints/sqs only |
| 16 functions = 4 HTTP + 1 WS + 7 SQS + 2 outbox + keepalive + backup | terraform/live/dev/{services,websocket,event-bus,outbox,keepalive,backup}.tf; 14 `lambda.ts` files + tools/keepalive + tools/backup |
| 7 queues: notification, chat, analytics, identity, media, moderation, realtime | terraform/live/dev/event-bus.tf `consumers` |
| Event matrix: consumer-to-event cells | parsers in services/<svc>/internal/adapters/inbound/sqs (realtime: MessageSent, MessageEdited, ReactionAdded/Removed, ReadAdvanced; notification: MessageSent, ReactionAdded, AccountDeleted; analytics: MessageSent, ReactionAdded, ProfileChanged, AdminChanged, ConversationChanged, AccountDeleted, MessageEdited ignored; moderation: MessageSent; chat: ProfileChanged, AdminChanged, BlockChanged, AccountDeleted; identity: AccountDeletionStepReported; media: AccountDeleted) |
| Chat relay hourly plus wake; identity relay per minute; Neon hours 17 days | docs/decisions.md D-145; terraform/live/dev/outbox.tf |
| WS carries heartbeat, typing and call frames; server pushes message, reaction, read, presence, typing, call | services/chat/contract/api/socket.ts |
| 20 hard rules, 7 ADRs unchanged | AGENTS.md; docs/ADR |
| Drift table rows updated (8 services, about 16 functions, 11 types; WS frames) | as above |
| Backup bucket and account-deletion queues defined in code, apply not verified | D-147, D-151 (qa/refresh-facts.md section 5) |
| Figures regenerated: container, event-matrix, allocation, four-dimensions | report/scripts/ch03_figs.py |
