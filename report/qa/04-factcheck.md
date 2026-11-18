# Chapter 4 fact-check (services, domain partitioning, data ownership)

Code commit measured: a4a6b6d (last commit on main that changed code; main HEAD 54bb684 only changed ops docs).
Kinds: M = measured by a script here; D = documented in a repo document (not re-checked against code); J = our judgement.
Re-run: `python3 report/scripts/ch04_schema.py; bash report/scripts/ch04_cross_schema.sh.txt; python3 report/scripts/ch04_change_locality.py;
python3 report/scripts/ch07_imports.py; python3 report/scripts/ch04_figs.py` (figures need Google Chrome; ch07_imports needs only Python).

| Claim in the chapter | Kind | Source |
|---|---|---|
| 7 services, each with contract/, internal/, db/migrations/, tests/ | M | `ls services/*`; AGENTS.md "Layout" |
| 12 Lambda entrypoints from services + keepalive = 13 | M + D | `ls services/*/internal/entrypoints/*/lambda.ts` = 12; docs/2026-11-15/03-allocation-views.md "13 AWS Lambda Functions"; scripts/check-deploy-matrix.sh |
| Source files per service (chat 123, identity 55, ai 47, analytics 38, notification 14, realtime 14, moderation 9; 300 total) | M | report/data/ch07-summary.json (per_service_files) |
| Test files per service (chat 60/18 ... moderation 4/2) | M | report/data/ch06-test-files.txt |
| Table 4.1 roles and owned data | D | docs/2026-11-15/01-module-views.md s.1; docs/reference/data-model.md |
| Notification and realtime have no contract folder; moderation has one file | M | report/data/ch07-components.csv; `find services/*/contract` |
| 447 non-merge commits, 287 touch code, 227 (79 %) touch one area; 120 one service, 21 two, 9 three to five; 31 service+client | M | report/data/ch04-change-locality.txt (ch04_change_locality.py, git log main --no-merges) |
| Domain vs technical partitioning definitions | D | Richards and Ford (cited); docs/course/MAPPING.md s.2 for the actor argument |
| Chat C4 component counts (34 application files, 17 domain files, 30 interfaces in ports.ts) | M | ch07-components.csv; ch07-interfaces.csv |
| Decision table D-06, D-100, D-102/103, D-104/105, D-129, D-130 with dates | D | docs/decisions.md sections 5, 7, 8, 9, 10, 29, 30 |
| D-129 reason ("architecture quantum"), Neon free plan 100 CU-hours, keepalive does not ping Neon | D | docs/decisions.md section 29 |
| Three databases: Supabase (identity, notification, ai, public), Neon ott-chat, Neon ott-analytics | D | docs/reference/data-model.md; docs/2026-11-15/README.md s.1 table "Database Topology"; terraform/live/dev/neon.tf |
| DynamoDB connections table shared by chat-ws, chat http, realtime | D | docs/2026-11-15/01-module-views.md s.4 matrix |
| No service names another service's schema in SQL or Drizzle declarations | M | report/data/ch04-cross-schema.txt (0 mentions); 5 pgSchema declarations, one per owning service |
| external-tables.ts exists only in notification (processed_events) | M | `find services -name external-tables.ts` |
| 27 distinct tables, 28 CREATE TABLE statements, 193 columns, 0 FOREIGN KEY, 0 CHECK, 0 REFERENCES | M | report/data/ch04-constraints.txt, ch04-tables.csv |
| Tables per schema ai 4, analytics 6, chat 7, identity 8, notification 1, public 1 | M | ch04-constraints.txt |
| 16 of 27 tables have deleted_at; the 11 without are listed | M | ch04-constraints.txt |
| Two hard deletes in production code: chat reaction-repository.ts:44 and platform/src/postgres/outbox.ts:70 (published rows older than 7 days) | M | report/data/ch04-cross-schema.txt |
| AGENTS rule 7 and NFR-10 say every table has deleted_at / nothing hard-deleted | D | AGENTS.md rule 7; docs/requirements.md NFR-10 (cited via data-model.md) |
| Account deletion sweep order and steps_done column | D + M | docs/decisions.md D-101; identity.account_deletions columns in ch04-tables.csv |
| messages.seq GENERATED ALWAYS AS IDENTITY, unique; unique (conversation_id, client_msg_id) | M | services/chat/db/migrations/20261029000000_chat_baseline.sql lines 255, 275 |
| Message insert upsert excerpt (lines 107-149) | M | services/chat/internal/adapters/outbound/store/message-repository.ts |
| Processed-events claim excerpt | M | services/notification/internal/adapters/outbound/store/event-store.ts |
| Handler names analytics, moderation, notification, realtime | M | report/data/ch07-connascence.txt item E |
| Trigger excerpt, relay behaviour (skip locked, stop at first failure, 7-day prune, rate(1 minute)) | M | identity baseline migration function identity.outbox_profile_changed; platform/src/postgres/outbox.ts; terraform/live/dev/outbox.tf |
| Newest-wins excerpt; two clocks profile_at and admin_at | M | services/chat/internal/adapters/outbound/store/directory-writer.ts |
| chat.users 6 columns, analytics.users 8, identity.profiles 7 | M | ch04-tables.csv |
| Events through the outbox: ProfileChanged, AdminChanged, BlockChanged, ConversationChanged; MessageSent and reactions inline | D | docs/decisions.md D-130; docs/2026-11-15/02-component-and-connector-views.md s.2.3 |
| MessageSent carries message and memberIds; 256 KB SNS bound | D | services/chat/contract/events/message-sent.ts; docs/decisions.md D-129 |
| Lag about one minute; rule 12 / D-49 conflict; IsAdmin and block check read copies | D | docs/decisions.md D-129; docs/reference/architecture-audit-2026-10.md finding 9 |
| Stale comment on BlockChecker in ports.ts (says it reads identity.blocks, never a copy) | M | services/chat/internal/application/ports.ts ~line 593 |
| No production classes (0 of 325 files) | M | report/data/ch07-ast-summary.json |
| Domain class diagram attributes | M | services/chat/internal/domain/*.ts (conversation, membership, message, media, system-event, message-kind, member-role, group-name, reaction-code) |
| messages.reply_to_id exists, Message type has no field for it | M | chat baseline migration line ~189; services/chat/internal/domain/message.ts |
| conversations.last_message_* stale by construction | D | docs/reference/data-model.md |

## Discrepancies found in the repository documents (for the team to fix; not edited here)

1. docs/reference/data-model.md names friend_requests columns requester_id, recipient_id; the migration has from_user_id, to_user_id.
2. data-model.md says identity.profiles is unique on lower(email) and lower(display_name) among live rows; the baseline creates plain (non-unique) indexes profiles_email_idx and profiles_display_name_idx. Only friend_requests has a unique index in identity.
3. docs/2026-11-15/01-module-views.md ER diagram uses `code` for the reaction column and `user_id` for profiles.id; the migrations use `reaction` and `id`.
4. AGENTS.md rule 7 (every table has deleted_at) and NFR-10 (no hard delete) do not mention the two exceptions above.
5. services/chat/internal/application/ports.ts comments on BlockChecker and Message.senderDisplayName still describe cross-schema reads of identity (before D-129).
6. tsconfig.base.json still declares `@media/*` path aliases for a service `media` that does not exist.
7. docs/course/MAPPING.md still describes 6 services, 9 deployment units, Go package names and a Shared Database; main has 7 services, 13 Lambda functions, 3 databases.
8. AGENTS.md rule 14 says contract/ is empty (audit finding 6 already flagged it).

## Open points (also \todo in the text)

- Whether identity moves to its own database (D-129 says it stays on Supabase).
- Reply feature: reply_to_id is not in the domain type on main.
- Not measured: real propagation lag of copies, largest event size, Neon compute-hours used, feature-level change locality.

## Refresh 2026-11-18 (main 7512db1; code commit 0769e86)

Re-run: `python3 report/scripts/ch07_imports.py; python3 report/scripts/ch04_schema.py; bash report/scripts/ch04_cross_schema.sh.txt; python3 report/scripts/ch04_change_locality.py; python3 report/scripts/ch04_figs.py`.
Script changes: ch04_schema.py now also parses `ALTER TABLE ... ADD COLUMN`; ch04_cross_schema.sh.txt includes media; ch04_change_locality.py reads origin/main (the local main ref lagged) and counts media.

| Claim now in the chapter | Kind | Source |
|---|---|---|
| 8 services; file counts chat 155, identity 66, ai 47, analytics 44, notification 16, realtime 17, moderation 9, media 6 (360) | M | report/data/ch07-components.csv (ch07_imports.py) |
| Test files unit / integration: chat 84/26, identity 29/8, ai 22/4, analytics 20/10, notification 9/5, realtime 9/2, moderation 4/2, media 3/1 | M | `git ls-files services/<s>/tests/{unit,integration} | grep -c '\.test\.ts$'` |
| 14 lambda.ts + keepalive + backup = about 16 | M | find |
| 537 non-merge commits, 353 touch code, 279 (79 %) one area; 171 touch a service: 135 / 25 / 11; 42 service+client | M | report/data/ch04-change-locality.txt |
| 17 migrations, 34 distinct tables (35 CREATE statements), 269 columns (35 from ALTER ADD COLUMN on 5 tables), per schema ai 4, analytics 10, chat 9, identity 9, notification 1, public 1; 0 FK, 0 CHECK | M | report/data/ch04-constraints.txt, ch04-tables.csv |
| 19 of 34 tables have deleted_at; 15 do not (8 analytics, chat outbox/reactions/users, identity account_deletions/admin_audit/outbox, public.processed_events) | M | ch04-constraints.txt |
| Hard deletes: reaction-repository.ts:44, platform outbox.ts:70, platform rate-counter.ts:69, analytics account-erasure.ts:46,48, chat account-erasure-store.ts:157, identity account-deletion-repository.ts:202 (auth.users); relay-call-signal.ts:192 is an in-memory Map | M | report/data/ch04-cross-schema.txt |
| 0 cross-schema mentions; 5 own-schema pgSchema files; 6th (moderation) only describes public.processed_events | M | ch04-cross-schema.txt; services/moderation/.../schema.ts |
| reply_to_id in domain: the Message type has `replyTo?: ReplyRef` (messageId + read-time ReplyOriginal), not a bare reply_to_id; also forwardedFromId, editedAt, mentions; Conversation.pinnedMessageId; system events message_pinned, message_unpinned, call_ended | M | services/chat/internal/domain/message.ts, conversation.ts, system-event.ts |
| D-145: hourly relay plus wake, port OutboxRelayTrigger, 2 s timeout, 1 invoke/s, skip locked, 17 days of Neon hours | D | docs/decisions.md D-145; qa/refresh-facts.md section 2 |
| D-130 events still inline: MessageSent, reactions; also MessageEdited, ReadAdvanced inline (publish after commit) | M | publish-message-sent.ts, edit-message.ts, mark-read.ts |
| AccountDeleted written to identity.outbox in the same transaction as the ban | M | identity account-deletion-repository.ts:93-97 |
| Deletion saga: steps chat, analytics, notification, media; statuses pending, in_progress, completed, blocked; steps_failed column; auth.users removed last; no grace period | M + D | identity domain/account-deletion.ts; migration 20261118120100; D-147 |
| Media consumer purges objects by prefix and reports step `media` | M | services/media/internal/application/handle-account-deleted.ts |
| Chat, identity and media consumers make no processed_events claim | M | grep processed_events in their internal/ folders (only a comment in directory-writer.ts) |
| Table 4.1 job text for new features | D | docs/requirements.md; qa/refresh-facts.md section 3 |

Open points: identity cut-over (TODO kept); real propagation lag, largest event size, Neon usage after D-145 not measured; docs/reference/data-model.md friend_requests column names (earlier finding) not re-checked.
