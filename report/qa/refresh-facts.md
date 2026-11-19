# Refresh facts: main as of 2026-11-18 17:12 +0700 (7512db1, PR #204)

Verified by reading code/docs/terraform in /Users/hoangphu/Downloads/ott-chat-report. "Written not applied" = docs say Terraform not applied; live state UNVERIFIED (no AWS access used).

## 1. Topology and events

| Fact | Now | Source |
|---|---|---|
| Service dirs | 8: ai, analytics, chat, identity, media, moderation, notification, realtime (clients: admin, macos, mobile, theme, web) | `ls services` |
| HTTP Lambdas (services.tf `local.services`) | 4: identity, chat, analytics, ai | terraform/live/dev/services.tf |
| Other Lambdas | chat-ws (1), SQS consumers (7), outbox relays (2: identity, chat), keepalive (1), backup (1) | websocket.tf, event-bus.tf `consumers`, outbox.tf, keepalive.tf, backup.tf |
| Lambda total | 16 (was 13: +media consumer, +identity consumer, +backup) | sum of above; media has no HTTP function |
| SNS->SQS consumers | 7 queues + 7 DLQs: notification, chat, analytics, identity, media, moderation, realtime (chat, identity, media new vs earlier) | terraform/live/dev/event-bus.tf |
| Event types | 11: chat 6 (MessageSent, MessageEdited, ReactionAdded, ReactionRemoved, ReadAdvanced, ConversationChanged); identity 5 (ProfileChanged, AdminChanged, BlockChanged, AccountDeleted, AccountDeletionStepReported) | services/chat/contract/events/, services/identity/contract/events/ |
| MessageRetracted | no contract file in chat/identity events dir; moderation publishes it per architecture.md. UNVERIFIED in code | docs/architecture.md:62 |
| Outbox-carried events | ProfileChanged, AdminChanged, ConversationChanged, AccountDeleted (+StepReported, BlockChanged via identity outbox, UNVERIFIED per-event) | docs/decisions.md D-130, D-147 |
| DLQ alarm | module default `dlq_alarm_threshold = 0` ("alarm on first message"); not overridden in live/dev; `alarm_actions` empty | terraform/modules/event-bus/variables.tf:50, live/dev/backup.tf:57 |
| Hourly/min schedules | identity outbox rate(1 minute); chat outbox rate(60 minutes) + invoke-on-write; backup cron(0 19 * * ? *) | terraform/live/dev/outbox.tf, backup.tf |

## 2. D-145 (outbox relay timing, NOT a MessageSent move)

| Fact | Source |
|---|---|
| D-145 did NOT move MessageSent to the outbox. It changes chat relay schedule: hourly safety net + async `InvocationType: Event` invoke of relay `live` alias after a committed conversation change (createGroup, rename, avatar, transferOwnership, openDirect-creates) | docs/decisions.md §34 (l.1610), table l.106 |
| Reason: Neon Free 100 CU-hours burned in 17 days by 1-min poll; corrects D-129 "scale-to-zero" and D-130 `rate(1 minute)` | same |
| D-130 text unchanged: "MessageSent and the reaction events stay inline for now" (best-effort). Still true on main: `publish-message-sent.ts`, `adapters/outbound/events/event-publisher.ts` | docs/decisions.md l.1459; services/chat/internal/application/publish-message-sent.ts |
| Overlapping relays safe (`for update skip locked`, integration test) ; unset `OUTBOX_RELAY_FUNCTION_NAME` = no wake (dev/tests) | D-145 |
| Port `OutboxRelayTrigger`, adapter `adapters/outbound/outbox/relay-trigger.ts`, use case `wake-outbox-relay.ts`; never throws, 2 s timeout, 1 invoke/s debounce + trailing | services/chat/internal/application/ |

## 3. Feature status

| Feature | Status | One line | Key files / commits | Decision |
|---|---|---|---|---|
| Reply FR-5.7 | merged | `replyToMessageId` on send; read-time quote preview in history/sync/search/events; web Reply action, quote bar, jump to original | 38b29e9 (API), 53c0cd9 (web), 87a3294 (e2e); web `modules/chat/components/ReplyAction.tsx` | none (FR-5.7 in requirements) |
| Forward FR-5.10 | merged | Server-side copy, `forwarded_from_id`, "Forwarded" mark, shares chat.send budget | 61e3ad3, 9d47d75; `application/forward-message.ts` | D-144 |
| Pin message FR-5.11 | merged | One pin/conversation, any member, system line `message_pinned`/`_unpinned`; direct-conversation deadlock fixed | `application/pin-message.ts`; c9f95c7 | D-144, D-153 (deadlock fix) |
| Pin/mute conversation FR-2.8 | merged | per-member `pinned_at/muted_at`, max 5 pins; mute = presentation only, no server-side notification suppression | `application/set-conversation-preferences.ts`; migration 20261118100000_chat_extras.sql | D-144 |
| Edit FR-5.12 | merged | Sender, text only, 15 min (`CHAT_EDIT_WINDOW_MINUTES`), own `MessageEdited` event, `changed_seq` trigger for /sync, no history | `application/edit-message.ts`, `contract/events/message-edited.ts`; 781795b | D-149 |
| @mention FR-5.13/8.4 | merged | `messages.mentions` [{userId,start,length}], group text only, max 20; `mention` notification; '@' badge | `application/resolve-mentions.ts`; web `model/mentions.ts`; 20261118120000_chat_edit_and_mentions.sql | D-149 |
| Read receipts FR-3.7 | merged (live) | server fans a read frame when position advances; web applies live; one shared socket per session. Delivered still = read (markDelivered only via putReadPosition; ch5 claim not re-checked) | df0269a, 80b35cf, 5f7a03e; `services/realtime/internal/application/announce-read.ts`, `contract/events/read-advanced.ts`, web `read-position.ts`, `stores/readStateStore.ts` | none new |
| Presence FR-3.4 | merged (shown) | peer online/offline in direct header; status dot uses presence token | 6e3eb20, 535e566 | D-10 |
| Typing FR-3.5 | merged (3 s fix) | indicator clears after 3 s as spec | 6d8e828 | D-11 |
| Two WS per tab | fixed | one shared realtime socket per session | 80b35cf, 5f7a03e; `clients/web/src/routes/sessionSocket.test.ts` | none |
| Theme | merged | shared Zalo-like tokens, light/dark/system, density, motion in `clients/theme` | bc6f579, e94e003, 32f45f3 | none (ui-redesign docs) |
| Responsive | merged | phone/tablet/desktop suites for web+admin, 44px targets, tables to cards <1024px | 607d9a2, 8d13255, e8560ce, 2be3dea, 5e280d8; tests/e2e responsive spec | none |
| Email-first sign-in | merged | email or Google, 6-digit code (`signInWithOtp`), name step for new; password path kept; needs hosted SMTP + `{{ .Token }}` templates (docs/ops/auth-providers.md) | 3ade894, d7813b2 | D-146 |
| Account deletion saga FR-1.10-1.12 | merged, Terraform not applied | identity soft-deletes+anonymises, bans sign-in in one tx with `AccountDeleted`; chat/analytics/notification/media erase and report StepReported; auth.users removed last; no grace period; messages stay "Deleted user"; admin re-send on failed/blocked | 7f6ba30; terraform/live/dev/account-deletion.tf; `application/erase-account.ts`, `handle-account-deleted.ts`; migration 20261118120100_identity_account_deletion_saga.sql | D-147 |
| Rate limiting FR-11, NFR-21 | merged, edge limits need apply | L1 API Gateway default 50/100 + 7 per-route keys (send 20/40, create conv 2/5, friend-req/contacts 3/6, upload-url 5/10 and 10/20), WS stage 50/100. L2 per-user fixed window in `<schema>.rate_counters` (chat, identity), fails open. Rules: chat.send 300/min, react 300/min, createGroup 60/h, search 120/min, identity.friendRequest 60/h, search 120/min. WS `chat.wsFrame` 30/10 s per connection in-container. 429 + `Retry-After` + `{error:{code:RATE_LIMITED,detail:{retryAfterSec}}}`. Web holds send as "Retrying…" in lane, resends same clientMsgId, 5 tries. API GW throttling not exercised live (D-148 says so) | 0f5a857; `application/rate-rules.ts`, `kernel/src/rate-limit.ts`, `platform/src/postgres`; terraform/config/limits; web `model/rate-limit.ts` | D-148 |
| Stats round 2 | merged | sent/received, top conversations, engagement, hour-of-day (24 UTC buckets), membership churn; 4 new analytics tables; churn counting date 2026-11-18 | 28cd403, d933290, 0769e86; 20261118140000_analytics_stats_round2.sql | D-150 |
| Admin dashboard UX | merged | KPI tiles with deltas, sections, merged group-membership chart, explained empty states, sortable tables, moderation triage (batch, shortcuts, undo) | 5c6e56a, e5fca66, b2ff298, e2f0d80 (clients/admin) | none |
| Backups | merged, Terraform written+planned, not applied | Node `COPY` per table to gz in S3 `ott-backups-dev-<account id>` (versioned, SSE-S3, private); Lambda `ott-backup-dev` 1024 MB/900 s; cron 19:00 UTC = 02:00 HCM daily; daily kept 14 d, weekly (Sunday) 56 d; 3 DBs (supabase, chat, analytics); data only, schema = migrations; RPO <= 24 h; alarms stale 26 h / slow / errors, `alarm_actions = []`; restore drill `make db-restore-drill` (manual, monthly, count(*) vs manifest, local DB); RTO not measured; no Object Lock, no 2nd region | fda5598; terraform/live/dev/backup.tf, terraform/modules/backup, tools/backup; docs/ops/backup-restore.md | D-151 |
| Moderation review FR-7.3 | merged, server-side | Approve = recorded, stays retracted. Reject + reason (wrongRetraction/needsReview/wrongReason/other); ONLY `wrongRetraction` restores (clears `retracted_*`, keeps seq, /sync converges). Changing verdict reverses restore. Audit `chat.moderation_reviews` append-only; routes `ANY /admin/moderation/{messageId}/review` owned by chat. Supersedes D-126 "client-only" | a28cef7; `application/review-moderation.ts`; 20261118130000_chat_moderation_reviews.sql; web admin | D-152 |
| 1-1 calls FR-14 | merged, Terraform not applied | WebRTC P2P; signalling as `call` frames on chat WS, relayed only in direct convs, never stored; call log = `call_ended` system message via `POST /calls/log`; kill switch `CALLS_ENABLED` (calls.tf `calls_enabled = true`; unset on, typo off; `GET /calls/status` probe); TURN rented (Cloudflare Realtime) behind `IceRelayProvider`, dev default `calls_turn_provider = "none"` = STUN only; limits chat.callFrame 150/10 s, callInvite 6/min, callLog/callIceServers 120/h; unproven on real network (symmetric NAT, Safari/Firefox, WebView) | 242a448, 94f9b19; terraform/live/dev/calls.tf; `application/relay-call-signal.ts`, `log-call.ts`, `get-ice-servers.ts`; web `modules/calls/` (call-machine, 36 tests); docs/ops/calls.md | D-153 |

## 4. AI 503

| Fact | Source |
|---|---|
| Provider outage itself not "fixed". Handled: ai Google executor retries at most 2 attempts after a fast 429/503/network failure with bounded backoff, SDK retry disabled | services/ai/internal/adapters/outbound/google/executor.ts:52-193 |
| Chat never relays raw provider error: every provider-originated failure gets generic `AI service is temporarily unavailable` (code and rate-limit detail kept, original to truncated log) | a9ab939; services/chat/internal/adapters/outbound/ai/ai-http-client.ts (+test) |
| No re-run of translate/summarise against a healthy provider found in docs. Live AI behaviour UNVERIFIED | grep docs, none |

## 5. Still not done (future-work candidates, per docs)

| Item | Source |
|---|---|
| Ringing a closed app / push (FCM, VoIP, CallKit) E20; FR-14.6 Won't | docs/requirements.md FR-14.6; D-153; feature-gaps §6 |
| Group calls parked (Lambda concurrency limit 10, increase requested; mesh 5-way ~600 frames; nothing built) | docs/plan/group-calls.md |
| Screen sharing, ICE restart, call history screen, missed-call badge | D-153 "What is not built" |
| Calls proven only against fakes/fake media; real TURN/NAT unproven | D-153, docs/ops/calls.md |
| HA / region standby, Cognito+Neon migration, Object Lock + CRR (user: deferred) | docs/plan/architecture-vision.md; memory ha-deferred |
| Hourly backups for Neon Free (RPO 1 h) not possible on Free; RTO unmeasured | D-151 |
| Group invite links, report-message-by-id, session/device management, message search (FTS), link previews, voice messages, disappearing messages, 2FA, phone OTP, data export, group roles beyond owner/member, leave/delete a direct conversation, scheduled send | docs/reference/feature-gaps.md §1-§4 (rows not marked shipped) |
| Polls: no hit in docs/plan or feature-gaps ("poll" hits are relay polling). Treat as not planned | grep docs |
| Server-side notification suppression for muted conversations (not done: no cross-service dependency) | D-144 |
| Android Back does not return to email step; `useAuth.signUp` exported but unwired; wrong vs expired code indistinguishable | D-146 Consequences |
| Edge 429 CloudWatch alarm, flagged-user multipliers, WAF/IP reputation | D-148 Not done |
| Auth endpoints throttled by Supabase only | D-148 |
| Terraform written, NOT applied (per decisions): account-deletion saga queues, backup, calls, rate-limit edge stages. Live state UNVERIFIED | D-147, D-151, D-153, D-148 |
| DLQ/backup alarms have no notification target | backup.tf, event-bus variables |

## 6. Counts

| Metric | Now | Earlier chapters | Source / how |
|---|---|---|---|
| Unit run (vitest.unit.config.ts) | 3,141 tests passed, 341 of 343 files passed, 14.3 s | 1,964 tests / 246 files | ran in this worktree; the 2 failed files fail to load (`zod` in services/media/tests/unit/entrypoints/sqs/main.test.ts, `postgres` in tools/backup/tests/unit/dump.test.ts): missing deps in this worktree's node_modules, not test failures. Their cases are not in the 3,141 |
| Test files (`*.test.ts(x)`) | 402 (services 238, clients 142, kernel+platform+tools 22) | 246 unit | find |
| Playwright specs | 113 (tests/e2e 18, tests/e2e/qa 95) | not re-compared | find `*.spec.ts` |
| Migrations | 17: ai 1, analytics 3, chat 7, identity 4, notification 1, platform 1 | UNVERIFIED earlier figure | `find services -path '*/db/migrations/*.sql'` + platform/db/migrations |
| New migrations 2026-11-18 | chat_extras, chat_edit_and_mentions, chat_rate_counters, chat_moderation_reviews, identity_rate_counters, identity_account_deletion_saga, analytics_stats_round2 | | file names |
| Decisions | highest D-153; 73 distinct D-ids in the table rows, 42 numbered sections in decisions.md (D-145..D-153 new; D-144 added Nov 18; D-146 etc. have table rows, D-146 and D-148 sections exist) | | grep decisions.md |
| FR rows | 75 (`| FR-x.y`) | | grep requirements.md |
| NFR rows | 21 (NFR-1..21; NFR-21 new) | | grep |
| New FR groups | FR-11 (11.1-11.4 rate limiting), FR-14 (14.1-14.6 calls); FR-10 AI; FR-9 sync; new rows FR-1.10-1.12, 2.8, 5.7, 5.10-5.13, 7.3, 8.4 | | requirements.md §2 |
| Requirements structure | numbering skips FR-12/13; §1.3 now excludes group calls only; §10 change log has duplicate version numbers (1.3 x2, 1.5 x2) and out of order; says "Voice and video group calls... out of scope" | | requirements.md l.76-80, 409-421 |
| Commits since 2026-11-17 on origin/main | 122 | | `git log --since=2026-11-17 origin/main` |

## 7. Docs corrected since?

| Doc | Corrected? | Detail |
|---|---|---|
| docs/architecture.md | NO | Still "7 logical services · 10 Lambda functions · 3 events" (l.75) and "Events (3): MessageSent · ReactionChanged · MessageRetracted" (l.62). Table 1.1 was edited (media consumer, identity consumer, ai, analytics-query rows) but headline counts stale; table lists `maintenance` row (UNVERIFIED vs terraform keepalive/backup) |
| AGENTS.md | NO | l.119-120 still: "GitHub Actions is unavailable on this account (billing)... ci.yml is kept correct but dormant". Same in .claude/skills/deploying and parallel-work |
| CI reality | contradicts AGENTS.md | `.github/workflows/` has deploy-dev.yml and pull-request.yml only (no ci.yml). `gh run list` latest 6: "Deploy to Dev" and "Check Pull Request" all success on 2026-11-18 (09:53-10:12 UTC). So Actions is running now. Run count not re-fetched (earlier claim 26 runs UNVERIFIED) |
| docs/reference/data-model.md | YES | has moderation_reviews, analytics round-2 tables, account_deletions note, mentions (D-149/150/152) |
| docs/requirements.md | YES | FR-5.7, 5.10-13, 7.3, 8.4, 11, 14, NFR-21 |
| dlq_alarm_threshold | unchanged | default 0 in module; no live/dev override |
| docs/ops | NEW | backup-restore.md, calls.md added |

## 8. Latency / NFR-1

| Fact | Source |
|---|---|
| Nothing new measured since the 2026-11-18 QA note (p50 570-600 ms, max ~1.5 s, client send-to-render incl. POST, cold start possible). No new number in docs/ or commits. NFR-1 still "< 200 ms p50 warm" in requirements, still not demonstrated | docs/requirements.md NFR-1; grep docs for 570/p50 found no new measurement |
| FR-3.3/QA BUG-2 (order) fixed earlier: client sends one at a time per conversation | 6ff70eb |
| Rate-limit adds one counter write per limited action before reads (not measured) | D-148 |
