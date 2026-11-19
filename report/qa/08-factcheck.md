# Fact-check, chapter 8 (distributed concerns)

Facts read from main at 54bb684 (2026-11-18) in /Users/hoangphu/Downloads/ott-chat. Paths are relative to that repository unless marked `report/`.
Figures: `report/scripts/ch08_figs.py` (kit: `report/scripts/ott_kit.py`).

| Claim in the chapter | Source |
|---|---|
| 5 consumers (notification, chat, analytics, moderation, realtime), one SQS queue and one DLQ each | `terraform/live/dev/event-bus.tf` (`consumers` map); `docs/2026-11-15/03-allocation-views.md` |
| maxReceiveCount 3, DLQ retention 14 days, redrive allowed only from its queue, visibility timeout max(30 s, 6 x timeout), DLQ-depth alarm period 300 s | `terraform/modules/event-bus/main.tf`, `variables.tf` |
| `alarm_actions` empty by default ("no on-call topic yet") | `terraform/modules/event-bus/variables.tf` |
| Ticket #32: 31 invocations, 0 successes, 7 messages parked (moderation without CHAT_API_BASE_URL) | comment in `terraform/live/dev/event-bus.tf` |
| Every consumer receives every event, no filter policy | `grep filter_policy terraform` finds nothing; `docs/architecture.md` section 3 |
| Consumers dedupe on `(event_id, handler)`; primary key | `platform/db/migrations/20261029130000_platform_baseline.sql` (`processed_events_pkey`); D-56 |
| Moderation marks the event last (it used to mark first: silent hole) | `services/moderation/internal/application/moderate-message.ts` comment |
| Detect-and-retract over HTTP with a service token; two rejected alternatives | D-115, D-116 in `docs/decisions.md` |
| Send path: membership check, banned-term check before write, INSERT with `ON CONFLICT (conversation_id, client_msg_id)`, ack, publish after commit awaited with errors swallowed | `services/chat/internal/application/send-message.ts`, `.../adapters/outbound/store/message-repository.ts`, `.../application/publish-message-sent.ts` |
| `seq` is `GENERATED ALWAYS AS IDENTITY`; trigger `messages_touch_summary` keeps `last_message_seq` in the same transaction | `services/chat/db/migrations/20261029000000_chat_baseline.sql` (lines 98, 208, 336); D-41, D-48 |
| Group changes are system messages in the same transaction | D-121 |
| Preview 140 characters; since D-129 the event also carries the message and member list; SNS 256 KB bound | `publish-message-sent.ts` (`PREVIEW_MAX_CHARS`); D-129 text |
| Outbox: trigger writes `<schema>.outbox` in the same transaction; relay `rate(1 minute)`, `FOR UPDATE SKIP LOCKED`, batch 100 (default), published rows kept 7 days, stops at first failure; full snapshots, newest `occurredAt` wins | `services/chat/db/migrations/20261029100100_chat_outbox.sql`, `platform/src/postgres/outbox.ts`, `terraform/live/dev/outbox.tf`, D-130 |
| MessageSent and reaction events still inline | D-130 last bullet; chat outbox migration comment |
| Copies up to one minute behind; chat reads admin flag and blocks from copies | D-129; `docs/reference/architecture-audit-2026-10.md` finding 9 |
| 410 GoneException: forget the connection, never fail a send | `services/realtime/internal/adapters/outbound/connections/connection-poster.ts`; `services/realtime/internal/application/announce-message.ts` (`connections.forget`) |
| Backoff min(30000, 500 * 2^n) ms | `clients/web/src/modules/chat/services/chatSocket.ts` (`backoffDelayMs`) |
| Sync cursor moves only from `nextSince`; one rerun if a request arrives during a sync; reconnect triggers sync | `clients/web/src/modules/chat/hooks/useSync.ts` |
| Connection row TTL 24 h | `services/chat/internal/adapters/outbound/connections/connection-repository.ts` (`TTL_WINDOW_MS`) |
| Heartbeat 60 s, presence by pull | D-10 (design; client interval not re-read) |
| Neon scale-to-zero after 5 idle minutes, not pinged; Supabase daily ping (D-39) | `terraform/live/dev/neon.tf` comment; D-39; `terraform/live/dev/keepalive.tf` |
| DNS zone managed by another project's Terraform | `terraform/live/dev/domain.tf` header comment |
| AI adapters for two vendors | `services/ai/internal/adapters/outbound/{google,openai}` |
| Neon free plan 100 CU-hours a month, suspends when used up | D-129 "Cost of it" |
| CloudFront egress free up to 1 TB vs S3 about 0.09 USD per GB | D-50 |
| CORS only for native shells | D-127 |
| Swift DecodeTests (fixture parity) | `clients/macos/Tests/OttDomainTests/DecodeTests.swift` |
| Logger: pino, `traceId` on every line, `token=` redacted, unit-tested | `platform/src/logger.ts`, `platform/tests/logger.test.ts` |
| No entrypoint calls `createLogger`; 9 entrypoint files use `console.error` | `grep -rn createLogger services platform` (only logger.ts and its test); `grep -rln "console.error" services/*/internal/entrypoints` (9 files) |
| No `traceId` field in any event contract | `services/*/contract/events/*.ts` (grep) |
| No tracing block in Terraform; X-Ray planned (F6) | `grep -ri 'tracing\|xray' terraform` finds nothing; `docs/plan/architecture-vision.md` line 286 |
| Log retention 7 days; Errors alarm period 60 s on service and consumer modules | `terraform/modules/service/{variables,main}.tf`, `terraform/modules/event-bus/main.tf` line 296 |
| Contract file counts chat 12 api + 7 events, identity 5 + 4, ai 2 (+ index), analytics 1, moderation policy.ts, notification and realtime none | `find services/*/contract -name '*.ts'` |
| Envelope: add never remove; eventId made once by the publisher | `services/chat/contract/events/envelope.ts` |
| `/v1/` prefix | D-14; `basePath: '/api/v1'` in `services/chat/internal/adapters/inbound/http/routes.ts` |
| oasdiff not built | `grep -rn oasdiff` over workflows, Makefile, scripts: nothing; D-28 "DEFERRED" |
| AGENTS.md rule 14 stale | audit finding 6 |
| Analytics parser now returns `'ignored'` for unknown types (F-19) | `services/analytics/internal/adapters/inbound/sqs/translate.ts` lines 92 to 115; `docs/ops/servant-findings.md` F-19 |
| NFR-1 not met end to end / not isolated: p50 about 570 to 600 ms, max about 1.5 s | `report/qa/qa-run-2026-11-18.md` |
| First open 6 to 10 s (cold start) | `/Users/hoangphu/Downloads/ott-chat-qa-report-2026-11-17.html` BUG-3 |
| WebSocket JWT in the query string | same report, BUG-1 side note; `platform/src/logger.ts` comment |

## Open points and discrepancies found while checking
- `terraform/modules/event-bus/variables.tf` declares `dlq_alarm_threshold` with no default and `terraform/live/dev/event-bus.tf` does not set it. The text says "DLQ not empty" from the variable description; the applied value was not read. Needs an AWS profile or the Terraform state.
- Comments in `event-bus.tf` and `moderate-message.ts` say "four deliveries"; the module default is 3 (`max_receive_count`). We use 3.
- `docs/decisions.md` D-69 says 1024 MB and a warmer; the allocation view says 128 to 256 MB. We cite no memory size for chapter 8.
- MAPPING.md says events carry a `bodyPreview`; the field is `preview` and D-129 adds the message. The chapter says so.
- The heartbeat interval (60 s) is from D-10; the client code was not read for it.
- No claim about the number of sagas beyond "none on main" (grep for saga finds only docs).

## Refresh 2026-11-18 (main 7512db1)
- "No saga" claim REMOVED. Account deletion is the first saga (D-147; `delete-account.ts`, `handle-account-deleted.ts` in chat/analytics/notification/media, `recordDeletionStep`). Terraform defined, apply status NOT verified.
- Queues: 7 (+7 DLQs) per refresh-facts s.1 (was five). Consumer figures in fallacy map and send-tx redrawn (ch08_figs.py "7 SQS queues"), "N ·" prefixes dropped from all ch08 titles.
- Outbox schedule: identity `rate(1 minute)`; chat hourly + async wake after committed conversation change (D-145, corrects D-129 "scale-to-zero" and D-130 minute poll). Inline events now also MessageEdited and ReadAdvanced.
- Fallacy rows 5 and 7: Neon 100 CU-hours used in 17 days (Nov 2026), D-145.
- Contract counts (files under contract/): api chat 13, identity 6, ai 2, analytics 1; events chat 9, identity 6 (`ls`). Includes envelope/union/helper files like the earlier count.
- `createLogger` still only in `platform/src/logger.ts` (grep): "no entrypoint calls it" still true; the old count "nine entrypoint files" dropped because entrypoints grew.
- DLQ alarm threshold: module default 0, no live override; `alarm_actions` empty for DLQ and backup alarms.
- Latency: no new measurement; one sentence added that later commits fixed failing QA items without re-measuring; rate limit adds one counter write (not timed).
