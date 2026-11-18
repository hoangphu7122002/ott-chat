# Fact-check: chapter 5 (software-defined flows)

Checked 2026-11-18 against `main` at 54bb684 (repo `/Users/hoangphu/Downloads/ott-chat`, read-only). Paths are relative to that repo unless they start with `report/`. "QA 11-18" = `report/qa/qa-run-2026-11-18.md` (dev session ott-chat-39, measured).

## Shared mechanisms (section 5.3)
| Claim | Source |
|---|---|
| CloudFront adds a secret header; `handleRequest` checks it before verifying a token | `platform/src/http/handle.ts`, `platform/src/http/origin.ts`, D-99 |
| `verifyAccessToken` reads alg from the header: HS256 secret local, ES256 JWKS hosted; keys built at module load | `platform/src/jwt.ts`, AGENTS rule 8 |
| SNS Standard, order never assumed | D-48, `services/chat/internal/adapters/outbound/events/event-publisher.ts` |
| No SNS filter policy; every consumer gets every event; raw delivery on | `grep filter_policy terraform` = empty; `terraform/modules/event-bus/main.tf:110`; `docs/architecture.md` s.3 |
| `batchItemFailures`; default receives 3, DLQ retention 14 days, alarm | `terraform/modules/event-bus/{main,variables}.tf` (max_receive_count=3, dlq_message_retention_seconds=1209600, ReportBatchItemFailures), D-57, NFR-15. Code comments in moderation/analytics say "four deliveries": stale, Terraform value used |
| Event table (publishers, consumers) | `docs/2026-11-15/02-component-and-connector-views.md` s.2.3; consumers confirmed in `services/{realtime,notification,analytics,moderation,chat}/internal/adapters/inbound/sqs/*` |
| State events via outbox, MessageSent/reaction inline | D-130 (`docs/decisions.md` s.30), `services/chat/internal/application/publish-message-sent.ts` |
| Four idempotency patterns | realtime `application/handle-message-sent.ts` + `adapters/outbound/store/event-store.ts`; analytics `adapters/outbound/store/analytics-writer.ts` (one `db.transaction`); moderation `application/moderate-message.ts`; directory `analytics-writer`/`directory-writer.ts` (`setWhere`) |
| Claim-then-act leaves a retry as duplicate | OUR READING of `handle-message-sent.ts` (claim before lookups, no unclaim). Code comment claims "retried from scratch". Untested |

## Flow 1 sign-up, sign-in
| Claim | Source |
|---|---|
| `supabase.auth.signUp` with display_name; one permitted direct Supabase call | `clients/web/src/modules/auth/hooks/useAuth.ts`, `.../services/supabaseClient.ts`, D-37, AGENTS rule 5 |
| trigger `on_auth_user_created` -> `identity.handle_new_user`, coalesce display_name/full_name/name/email local part, 50 chars | `services/identity/db/migrations/20261030170000_identity_oauth_profile_trigger.sql`, baseline migration line ~445 |
| `profiles_outbox` writes ProfileChanged only on visible change | baseline migration `outbox_profile_changed` |
| Function comment "if it fails, sign-up fails" | baseline migration COMMENT on `handle_new_user` |
| `signInWithOtp` shouldCreateUser; sanitised errors | `useAuth.ts`, `modules/auth/model/rules.ts` |
| 401 -> refresh once, shared refresh, replay marked | `clients/web/src/api/httpClient.ts` |
| Relay: limit 100, SKIP LOCKED, stop at first failure, 7-day retention, at least once | `platform/src/postgres/outbox.ts` |
| ~1 minute lag; block took effect at once before D-129 | D-129 "Cost of it" |
| Name resolves to null while copy missing | `services/chat/internal/adapters/outbound/store/message-repository.ts` (left join comments) |
| Lock via `banned_until` | D-126, `docs/2026-11-15/identity/02-...` |
| Cognito plan exists, not built | `docs/plan/cognito-migration.md` (plan only) |

## Flow 2 send
| Claim | Source |
|---|---|
| send queue per conversation (QA BUG-2, 6ff70eb); retry same clientMsgId; merge by id, sort by seq, sending sorts last | `clients/web/src/modules/chat/hooks/useSendMessage.ts`, `model/send-queue.ts`, `model/merge.ts`; git log 6ff70eb |
| Order of checks in `sendMessage` | `services/chat/internal/application/send-message.ts` |
| INSERT ON CONFLICT (conversation_id, client_msg_id), no-op update, RETURNING | `.../store/message-repository.ts` `send`; baseline migration unique constraint comment D-08 |
| seq GENERATED ALWAYS AS IDENTITY; trigger `messages_touch_summary` | `services/chat/db/migrations/20261029000000_chat_baseline.sql` |
| Event fields, preview 140 chars, enrich memberIds + MessageDto, publish awaited, failure swallowed, 201 after publish | `publish-message-sent.ts`, `store/event-enricher.ts`, `send-message.ts` |
| `docs/architecture.md` s.1.2 sketch shows WS send and SNS after ack (older) | `docs/architecture.md` (dated 2026-09-21) vs code on main (`postMessages` HTTP) |
| Notification: one row per member except sender; system skipped before claim | `services/notification/internal/application/handle-message-sent.ts` |
| `chat.outbox` via trigger `conversations_outbox` | `services/chat/db/migrations/20261029100100_chat_outbox.sql` |
| Group changes = system messages, same transaction | D-121 |
| Duplicate-free send, order 1..5 PASS | QA 11-18 |
| NFR-1: p50 ~570-600 ms, max ~1.5 s, includes RTT and cold start, server not isolated: NOT MET end to end / not isolated | QA 11-18 (wording as written); NFR-1 in `docs/requirements.md` |
| Commit-order gap of seq | OUR READING (sequence assigned at insert, visible at commit); no code/test/doc handles it; marked `\todo` |
| Message states (sending/failed client-only; sent/delivered/read/retracted stored) | `model/merge.ts`, `useSendMessage.ts`, `read-state-repository.ts`, `message-repository.ts` `retract` |

## Flow 3 real time
| Claim | Source |
|---|---|
| Separate WS API; token in query string | D-111, D-110, `services/chat/internal/adapters/inbound/ws/handlers.ts` |
| DynamoDB on-demand, TTL expiresAt, GSI userId | D-112, `services/realtime/.../connections/connection-repository.ts` |
| Heartbeat 60 s while visible; presence online within 2 min | `clients/web/src/modules/chat/hooks/usePresence.ts`, D-10, `docs/2026-11-15/chat/02-...` (getPresence) |
| `$disconnect` idempotent forget | `ws/handlers.ts` |
| Fan-out in realtime; claim, listForUsers per member with TTL filter, MessageFrame same DTO, forget on failure | D-113, `services/realtime/internal/application/{handle-message-sent,announce-message}.ts`, `contract/api/socket.ts` |
| Typing: 3 s window, groups >= 10 silent, typist from connection | `services/chat/internal/application/relay-typing.ts`, `ws/handlers.ts`, D-11 |
| Reconnect backoff 500*2^n cap 30 s; onReconnect refetch, backfill, sync | `clients/web/src/modules/chat/services/chatSocket.ts`, `hooks/useChatSocket.ts` |
| ReadFrame, PresenceFrame never emitted | `contract/api/socket.ts` comments; grep over `services/chat`, `services/realtime` finds no emit |
| QA: 16/16 delivered, typing ~0.4 s; gaps: ReadFrame, two sockets, presence UI, typing 5 s | QA 11-18; `ConversationListPage.tsx:16` and `ConversationPage.tsx:238` both call `useChatSocket()`; `hooks/useTyping.ts` `EXPIRY_MS = 5_000` |
| Two sockets -> double posts, merge by id makes it harmless | OUR READING (not measured) |
| Live delivery broken on first QA, fixed d256834 | git log d256834 subject |
| Fan-out removed from sender (FR-4.4) | comment in `send-message.ts` |

## Flow 4 delta sync
| Claim | Source |
|---|---|
| Query, cursor greatest(seq, changed_seq), join = authorisation, limit+1, default 100 max 500 | `.../store/sync-reader.ts`, `application/sync-since.ts`, `handlers/sync.ts` |
| changed_seq triggers on retract/body change and on reactions | baseline migration (`bump_message_changed_seq`, `..._for_reaction`) |
| Runner: cursor saved after messages, seed rule, only from nextSince, one run at a time, triggers, drop unlisted | `clients/web/src/modules/chat/hooks/useSync.ts`, `model/sync.ts` |
| 200 messages per conversation, sign-out deletes DB; 32-64 ms and 54-56 ms lag | D-119 |
| Out-of-order commit can skip a row | OUR READING, untested; `\todo` |

## Flow 5 read receipts
| Claim | Source |
|---|---|
| debounce 800 ms, highest seq only, only forward | `hooks/useReadReceipts.ts`, `model/read-position.ts` |
| `putReadPosition` -> markDelivered then markRead, greatest() in SQL, 204 | `handlers/read-state.ts`, `application/mark-*.ts`, `store/read-state-repository.ts` |
| Seen-by from members' lastReadSeq (pull) | `application/list-members.ts`, `model/read-position.ts` |
| Only caller of markDelivered is that handler -> delivered == read | OUR READING (grep) |
| No ReadFrame sent; "seen by" only after reload | QA 11-18 |
| Two columns, not a receipts table | D-09 |

## Flow 6 media
| Claim | Source |
|---|---|
| MEDIA_LIMITS, TTLs (5 min / 2 h), key prefix | `services/chat/contract/api/media.ts` |
| presigned POST with content-length-range, Content-Type pinned, Content-Disposition for documents; verify (prefix, single uuid segment, HeadObject, real type/size) | `.../media/media-signer.ts`, `application/send-message.ts` |
| upload-url handler checks | `handlers/media.ts` `postMediaUploadUrl` |
| view-url: member + `mediaBelongsToConversation` (key or posterKey, seq > joinedAtSeq) | `handlers/media.ts`, `message-repository.ts` |
| Poster frame 1 s in, retry once on expired presign | `clients/web/src/modules/chat/media/attachMedia.ts` |
| CloudFront signed URL, key group, compress off, OAC | D-50, D-117, `docs/2026-11-15/02-...` s.2.5 |
| No lifecycle rule for orphan uploads (D-54 describes `pending/` + 1 day) | D-54 vs `uploads/` prefix in `media.ts`; `grep lifecycle terraform/modules/media/main.tf` = no rule (OUR FINDING; `\todo` to confirm) |
| e2e test exists, not rerun | `tests/e2e/media-roundtrip.spec.ts` |

## Flow 7 moderation
| Claim | Source |
|---|---|
| Two tiers, race 3.5 s vs 4.0 s, moderation dead one release, lists disjoint + test | D-116, `services/moderation/contract/policy.ts`, `domain/banned-terms.ts` |
| Consumer steps: system skipped, hasProcessed, scan preview, PATCH via CloudFront with service token, act then mark | `services/moderation/internal/application/moderate-message.ts`, `entrypoints/sqs/main.ts`, `adapters/outbound/http/retraction-client.ts` |
| Preview = first 140 chars, empty for media | `publish-message-sent.ts` (`buildPreview`); moderation docstring "FR-7.1 known limitation" |
| patchMessage: two caller kinds, reason rules, invalid token refused | `handlers/retraction.ts` |
| retractMessage rules; SQL guard; 404 = done | `application/retract-message.ts`, `message-repository.ts` `retract` |
| changed_seq bump on retract | baseline migration |
| No MessageRetracted event or frame | `docs/2026-11-15/02-...` s.2.3 note; D-116 "still open" |
| Admin log `retracted_by IS NULL` | `docs/2026-11-15/chat/02-...` (getAdminModeration), D-126 |

## Flow 8 analytics
| Claim | Source |
|---|---|
| batch size 10 | `terraform/modules/event-bus/variables.tf` (batch_size default 10) |
| parse, ignored types, system ignored | `adapters/inbound/sqs/translate.ts`, `application/record-chat-event.ts` |
| One transaction: claim + increments; ReactionRemoved untouched; UTC day of occurredAt | `adapters/outbound/store/analytics-writer.ts`, `domain/day.ts` |
| Directory writer newest wins, two clocks | `adapters/outbound/store/directory-writer.ts` |
| Idempotency proven by integration test; live replay blocked | `services/analytics/tests/integration/analytics-writer.test.ts`; QA 11-18 (BLOCKED) |
| Stats rendered real data | QA 11-18 |
| D-46 CQRS, D-118 system-wide, D-125 admin-only | `docs/decisions.md` |
| processed_events retention | not found: `\todo` |

## Flow 9 AI
| Claim | Source |
|---|---|
| Exact routes override ai proxy; chat -> ai via CloudFront + service token; 18 s timeout | D-143, `docs/2026-11-15/02-...` s.2.1, `services/chat/.../ai/ai-http-client.ts` |
| translate checks (404/403/409/400, 4,000 chars, skipped) | `services/chat/internal/application/translate-message.ts`, `domain/ai-text.ts` |
| summarise: <= 200 msgs, prompt cap 12,000, Speaker N, 800 tokens, temp 0.1 | `application/summarize-conversation.ts`, `domain/ai-text.ts` |
| kill switch 30 s fail closed; consent required for translate/summarize; notice version 2026-11-15 | `services/ai/internal/application/check-and-reserve.ts`, `domain/feature.ts`, `domain/consent.ts`, `docs/2026-11-15/02-...` s.2.6 |
| cache key feature+model+SHA-256, 24 h | `application/execute-text.ts` |
| reserveUsage: reap, idempotency, FOR UPDATE on 3 rows; caps 0.05/2.00/20 USD; TTL 60 s; statuses | `adapters/outbound/store/usage-repository.ts`, `domain/usage-policy.ts` |
| Gemini deadline 12 s, min 10 s, no retry on timeout, backoff cap 1 s | `adapters/outbound/google/executor.ts`, git eee5b1b |
| chat passes fresh id as idempotency key | `translate-message.ts`/`summarize-conversation.ts` (`ports.newId()`) |
| Provider seam | D-142, `docs/2026-11-15/02-...` s.2.6 |
| 429 fields retryAfterSec/resetAt | `docs/2026-11-15/02-...` s.2.6; `ai-http-client.ts` |
| FR-10 BLOCKED (provider 503 on both calls) | QA 11-18 |

## Reply (refreshed 2026-11-18)
| Claim | Source |
|---|---|
| Reply is merged: `replyToMessageId` on send; target checked (404 deleted; INVALID for other conversation, system message, at or below `joinedAtSeq`); stored in `reply_to_id` | `services/chat/internal/application/send-message.ts` l.225-245 |
| Quote resolved at read time by correlated subquery (`replyPreviewOf`), 140 chars, blank if retracted or not text, NULL below the reader's floor | `adapters/outbound/store/reply-preview.ts`; used in `message-repository.ts` |
| Web: Reply action, quote bar, jump to original; commits 38b29e9, 53c0cd9, 87a3294 | `clients/web/src/modules/chat/components/ReplyAction.tsx`; refresh-facts s.3 |
| Forward (D-144), edit (D-149, 15 min, `MessageEdited`, analytics ignores), mention (D-149, max 20) | refresh-facts s.3; `record-chat-event.ts` l.37; `send-message.ts` resolveMentions |

## Refresh 2026-11-18 (main 7512db1)
| Claim | Source |
|---|---|
| Flow 10 account deletion saga: request transaction (anonymise, end contacts/blocks, ban, saga row, `AccountDeleted` in outbox), 4 consumers, report back, identity removes `auth.users` last, `failed` on last attempt (3), admin re-drive, no grace period | D-147; `identity/internal/application/delete-account.ts`; `chat/internal/application/handle-account-deleted.ts`; `media/.../handle-account-deleted.ts`; `identity/contract/events/*` |
| Saga uses no `processed_events` claim | D-147 decision 2 |
| Terraform for the saga: defined in code, apply status NOT verified (not applied per D-147) | `terraform/live/dev/account-deletion.tf`, `event-bus.tf` |
| Read receipts live: `markRead` publishes `ReadAdvanced` only if mark advanced; realtime `handleReadAdvanced` claim + `announceRead` posts `read` frame to every member connection, reader's devices included; delivered still only via `putReadPosition` | `chat/internal/application/mark-read.ts`; `realtime/internal/application/announce-read.ts`, `handle-read-advanced.ts`; `handlers/read-state.ts`; commits df0269a, 80b35cf, 5f7a03e. Live behaviour NOT re-measured |
| 11 event types; 7 queues + 7 DLQs; MessageEdited and ReadAdvanced consumed by realtime only | refresh-facts s.1; `realtime/.../sqs/handlers.ts`; no filter policy (grep terraform) |
| D-145: chat relay hourly + async wake after committed conversation change; identity relay every minute | D-145; `terraform/live/dev/outbox.tf` |
| Rate limits: edge 50/100 default + 7 route keys; per-user fixed window in `<schema>.rate_counters`, fails open; defaults 300/min send+react, 60/h createGroup, 120/min search, identity 60/h friend request; ws 30/10 s; 429 + `Retry-After` + `RATE_LIMITED`; web holds send "Retrying", same clientMsgId, 5 tries | D-148; `chat/internal/application/rate-rules.ts`; `kernel/src/rate-limit.ts` l.30,88; `platform/src/http/respond.ts` l.59; `web model/rate-limit.ts`. API GW throttling not exercised live (D-148); edge stages apply status not verified |
| Moderation review: approve stays retracted; reject needs reason, only `wrongRetraction` restores; append-only `chat.moderation_reviews`; supersedes D-126 client-only | D-152; `review-moderation.ts` |
| Stats round 2 folds into existing upserts; "received" derived at read time; system messages feed membership/churn only; edits ignored | D-150, D-149; `record-chat-event.ts` |
| AI 503: executor max 2 attempts after fast 429/503/network, SDK retry off; chat returns generic message; provider outage not fixed, no re-run | `services/ai/.../google/executor.ts`; a9ab939; `ai-http-client.ts` |
| QA gaps 1-4 (ReadFrame, two sockets, presence, typing 5 s) fixed by later commits, NOT re-measured: 80b35cf/5f7a03e (shared socket), 6e3eb20/535e566 (presence), 6d8e828 (typing 3 s) | refresh-facts s.3 |
| Calls frames ride the chat socket, direct convs only, not stored, rate-limited per connection | D-153 |
| Sign-in is email-first (6-digit code, needs hosted SMTP + template), password path kept | D-146; `docs/ops/auth-providers.md` |

## Figures
Generator `report/scripts/ch05_figs.py` (servant kit). 10 sequence diagrams (flow 10 account deletion new; flow 5 read receipts redrawn with the ReadFrame push), 1 event flow (redrawn with 7 queues and 11 event types), 2 state diagrams. Every label above is in the claims here. Step numbers in the text match the figures (checked by hand against the script).

## Open points
1. `\todo` commit-order test for the sync cursor (flow 4).
2. `\todo` confirm no S3 lifecycle rule exists outside `terraform/modules/media` (flow 6).
3. `\todo` processed_events retention (flow 8).
4. Realtime claim-then-act drop after a lookup error and double sockets are our readings, untested.
5. Cross-references `sec:ch04`, `sec:ch10`, `sec:ch13` assume the other chapters keep the stub labels.
