# Plan — Release #10: the browser remembers (D-119)

**Symptom.** Every reload, new tab or reopened browser shows "Loading…" on
every screen, because all client state lives in memory. In-app navigation is
already instant; a reload is not.

**Decision.** D-119: one IndexedDB database per signed-in user. Stores hydrate
from it, write through to it, and `GET /api/v1/sync` (FR-9.3, built in the QA
round as W-10) fetches only what changed. Sign-out deletes it.

This release is **client only**. No service, no migration, no Terraform: the
server half (`/sync`, `changed_seq`) already shipped.

---

## 0. The seam (T0, done on `main`)

Everything the tickets share is already in place, so they can run in parallel:

| Piece | Where | What it fixes |
|---|---|---|
| `ClientStorage` interface: `chat` cache, `query` key-value, `wipe()` | `clients/web/src/shared/storage/clientStorage.ts` | the contract T1 implements and T2–T5 consume |
| `createMemoryClientStorage()` + `trimForCache` + `MAX_CACHED_MESSAGES_PER_CONVERSATION = 200` | same file | tests use it; it is also the fallback when IndexedDB is refused |
| `ClientStorageContext` / `useClientStorage()` (`null` = nothing cached) | `shared/storage/ClientStorageContext.tsx` | T3 and T4 read the storage without waiting for T2 |
| `ChatService.sync(since, limit)` (real + mock) | `modules/chat/services/` | T3 calls it; nobody edits the service interface |
| `reset()` on `conversationsStore`, `messagesStore`, `readStateStore` | `clients/web/src/stores/` | T5 calls them |
| deps `idb`, `@tanstack/react-query-persist-client`, `@tanstack/query-async-storage-persister`, dev `fake-indexeddb` | `clients/web/package.json` | nobody else edits the lockfile |

## 1. Tickets

| # | Ticket | Owns (files it may create/edit) | Depends on |
|---|---|---|---|
| **T1** | **IndexedDB adapter.** `openClientStorage(userId): Promise<ClientStorage>`, one database per user (`ott-chat-cache:<userId>`), `wipe()` = close + `deleteDatabase`. Falls back to `createMemoryClientStorage()` if opening fails. A shared **contract test** runs against both the memory and the IndexedDB implementation (fake-indexeddb). | `shared/storage/indexedDbStorage.ts`, `shared/storage/*.test.ts` | T0 |
| **T2** | **Hydrate + write-through.** Open storage for the signed-in user and provide it via `ClientStorageContext`. On start, hydrate `conversationsStore` (`loaded: true` from cache, so no "Loading…") and `messagesStore` (messages + `nextBeforeSeq`). Subscribe and write through, debounced. The network still revalidates exactly as today, so the cache only makes the first paint instant. | new `shared/storage/ClientStorageProvider.tsx`, new `stores/persistence.ts`, `App.tsx` (provider placement only) | T0 (uses memory storage until T1 lands) |
| **T3** | **Delta sync.** Pure `model/sync.ts`: fold a `SyncPageDto` into per-conversation lists (replace by `id`) via `merge`. `hooks/useSync.ts`: run after hydration, on socket reconnect, on `online`, on `visibilitychange` to visible. Loop while `hasMore`, then `saveSyncCursor(nextSince)`. The cursor advances **only** from `nextSince`, never from a seq seen elsewhere. First run with no cursor: seed from the max `seq` in the snapshot. Opening a conversation still revalidates its newest page, so a missed change is corrected there. A conversation that disappears from `listConversations` → `dropConversation`. | `modules/chat/model/sync.ts` (+test), `modules/chat/hooks/useSync.ts`, one call site in the chat shell | T0 |
| **T4** | **Persist TanStack Query.** `PersistQueryClientProvider` with an async-storage persister over `storage.query`. Persist profile, contacts and statistics only (not user search). `maxAge` 24h; `buster` = app version. | `configs/tanstack-query.config.ts`, `App.tsx` (the Query provider only) | T0 |
| **T5** | **Sign-out ends it.** On sign-out, **and** on a different user signing in in the same tab: `storage.wipe()`, `queryClient.clear()`, every store's `reset()`. This also fixes a bug that exists today: the in-memory stores already keep the previous user's list after a sign-out. | `modules/auth/hooks/useAuth.ts` (or a listener beside it), new `shared/storage/resetClientState.ts` | T0 |

T2 and T4 both edit `App.tsx`, but different providers in it: T2 owns the
storage provider, T4 the Query provider. The lead merges T2 first.

## 2. Done means (checked by evaluators, not by the author)

1. Reload `/` and a conversation: the list and the last messages render
   **before any `/conversations` or `/messages` response**, measured by blocking
   the network in Playwright.
2. Offline catch-up: device B is closed, A sends 3 messages, retracts one older
   message and reacts to another. B reopens: all of it shows, and the
   network log shows `/sync` and **no full history refetch**.
3. Removed from a group while away → that group and its messages are gone
   from B's list and from B's IndexedDB.
4. Sign out → the IndexedDB database for that user no longer exists, and the
   next user on the same browser sees none of the first user's data, even
   before their own list loads.
5. Private window or IndexedDB refused → the app works exactly as before
   (loading states, no errors).
6. Nothing regresses: `make ci` green, `make test-e2e-qa` no new failures.

## 3. Not in this release

- Offline **sending** (an outbox that retries after reconnect). Only reading
  is local-first here.
- Encryption at rest. It is named as D-119's cost; the browser's origin
  isolation is the boundary.
- Media bytes. Images and videos stay behind signed CloudFront URLs, whose
  cache the browser already handles.
