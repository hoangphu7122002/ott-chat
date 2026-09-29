> Archived guide. Start with the [consolidated overview](../README.md). Claims below reflect the original review and may describe older code.

# Codebase review findings

Reviewed 2026-09-27 at `77be9af`. Scope: representative end-to-end message flows, session state, consumer handling, migrations, infrastructure definitions, and development gates. This is a static review, not an exhaustive audit. Findings below are supported by source inspection; reproduction scenarios have not been executed.

## 1. High: chat data survives an account change

**Evidence:** [useAuth](../../../clients/web/src/modules/auth/hooks/useAuth.ts) clears the token on sign-out but does not clear application stores. [messagesStore](../../../clients/web/src/stores/messagesStore.ts) is a module singleton keyed only by conversation ID. [useMessages](../../../clients/web/src/modules/chat/hooks/useMessages.ts) immediately reads cached messages and retains them when a fetch fails. [useConversations](../../../clients/web/src/modules/chat/hooks/useConversations.ts) retains the previous list until a successful replacement arrives.

**Impact:** After account A signs out and B signs in without reloading the page, A's cached conversation metadata can remain visible during loading or a failed request. Navigating to a previously loaded conversation can expose A's cached messages even if B's server request is refused. Server authorization does not remove data already held by the browser.

**Suggested fix:** Reset user-scoped stores and query caches on sign-out/account changes, and cancel or ignore in-flight requests from the old session. Include user identity in cache ownership.

**Verification:** Load private messages as A, sign out, sign in as B in the same tab, then open A's former conversation URL while the API returns 403 or is unavailable. Assert that no A data is rendered, including after delayed A requests resolve.

## 2. High: retrying one message creates a second analytics event

**Evidence:** The [repository](../../../services/chat/internal/adapters/outbound/store/message-repository.ts) returns the existing message for a duplicate `(conversationId, clientMsgId)`. [sendMessage](../../../services/chat/internal/application/send-message.ts) then creates a new `eventId` with `uuidv7()` on every successful result, including retries. The [analytics writer](../../../services/analytics/internal/adapters/outbound/store/analytics-writer.ts) deduplicates by event ID and handler before incrementing counters.

**Impact:** A lost HTTP response followed by a normal retry stores one message but can count two messages in analytics. Other consumers can also repeat effects because they receive distinct event IDs for the same logical message. A retry on a later day can attribute additional activity to that day.

**Suggested fix:** Persist a stable event identity and original occurrence time with the message operation. An outbox can support both logical deduplication and reliable delivery. Simply skipping publication on duplicate inserts would leave the publication-loss issue below unresolved.

**Verification:** Send twice using the same conversation and client message ID, consume both publications, and assert one message and one analytics increment attributed to the original send time.

## 3. High: retractions do not update already connected recipients

**Evidence:** [retractMessage](../../../services/chat/internal/application/retract-message.ts) updates storage and returns. Its [HTTP handler](../../../services/chat/internal/adapters/inbound/http/handlers/retraction.ts) returns the updated DTO only to the caller. The [event union](../../../services/chat/contract/events/chat-event.ts) includes no retraction event, and [useChatSocket](../../../clients/web/src/modules/chat/hooks/useChatSocket.ts) handles messages and reactions only.

**Impact:** A recipient who already received the original content has no retraction notification to replace it. The original can remain displayed until a later history refresh covers that message. This affects both sender retraction and asynchronous moderation. Reconnect backfill does not guarantee a refresh of every older cached message.

**Suggested fix:** Publish and deliver an authorized retraction update, then replace the cached message with a tombstone retaining its sequence. Specify recovery for retractions missed while offline.

**Verification:** Deliver a message to two live clients, retract it through the API, and assert both hide its body and attachment without reloading. Repeat with the recipient disconnected during retraction.

## 4. Medium: durable messages can permanently miss downstream processing

**Evidence:** [sendMessage](../../../services/chat/internal/application/send-message.ts) stores the message before publication, ignores a failed publication Result, and catches publisher exceptions. The [SNS adapter](../../../services/chat/internal/adapters/outbound/events/event-publisher.ts) returns publication errors. This flow contains no durable outbox/retry record.

**Impact:** If SNS fails after storage succeeds, the sender receives success while realtime delivery, analytics, notifications, and asynchronous moderation may never see the message. History retrieval recovers the message body but does not repair consumer effects.

**Assessment:** This is explicitly documented as best-effort behavior in code. It is a reliability limitation that should be accepted explicitly against requirements or corrected before claiming reliable event processing.

**Suggested fix and verification:** Store an outbox event atomically with the message, retry publication, and retain consumer idempotency. Inject an SNS failure after commit, restore SNS, and verify eventual processing exactly once at the logical-effect level.

## 5. Medium: project guidance describes an older implementation

| Evidence | Mismatch |
| --- | --- |
| [Root README](../../../README.md) | Says there is no application code; describes reactions as a content type and desktop shipping as present |
| [AGENTS.md](../../../AGENTS.md) rule 14 | Says contracts are empty, while identity/chat/analytics API contracts exist |
| [Architecture document](../../architecture.md) | Describes nine functions, separate media/maintenance functions, WebSocket sending, and different event names |
| [Course mapping](../../course/MAPPING.md) | Contains older Go/code-generation references and design claims that need source verification |
| [Testing skill](../../../.claude/skills/testing/SKILL.md) | Suggests a frontend test script absent from the web manifest |
| [Makefile](../../../Makefile) | Calls `ci-full` “every test,” but does not run Playwright or architecture-rule verification |

**Impact:** New contributors can use invalid commands, misread scope, or repeat unsupported claims in the graded report.

**Suggested fix:** Reconcile the introductory documents and course evidence against source and actual validation results. Distinguish implemented, tested locally, and verified deployed. These new overview files provide a reading guide; existing documents were left unchanged in this review.

## 6. Strengths observed

1. Business use cases receive ports, making isolated tests practical.
2. Shared API/event contracts provide explicit boundaries between services and the client.
3. Message insertion and conversation-summary maintenance share a database transaction through a trigger.
4. Analytics claims an event and updates its aggregates in one transaction, protecting against redelivery of the same event ID.
5. SQS entrypoints return per-record failures rather than failing an entire successful batch.
6. Root unit-test discovery includes frontend tests; architecture verification deliberately injects invalid imports.

## 7. Recommended order

1. Fix session data isolation and add the account-switch regression scenario.
2. Make event identity stable and publication recoverable together.
3. Complete live and offline retraction propagation.
4. Reconcile documentation, then run local gates and browser scenarios.
5. Gather separate cloud smoke-test and release evidence for the report.

No application code was modified. Tests were not run because the required tools and installed dependencies were unavailable in the review shell.
