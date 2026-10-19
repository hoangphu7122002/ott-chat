# clients/macos architecture

The Swift package mirrors [ADR-001](../../docs/ADR/ADR-001-codebase-architecture.md): Screaming at the
top, Clean inside, closed layers. **SwiftPM targets are the boundaries**, so a wrong-way import is a
compile error, not a lint finding.

```
OttApp ──► OttAdapters ──► OttApplication ──► OttDomain ──► OttKernel
   │            │                                              ▲
   │            └──────────► OttPlatform ──────────────────────┘
   └──► OttApplication / OttDomain   (views and view models)
```

| Target | ADR-001 ring | Holds | Depends on |
|---|---|---|---|
| `OttKernel` | `shared/kernel` | No I/O, no business meaning: `WireEnum`, `ErrorCode` / `AppError`, `TimeSource`, `OttDates`, `Ids` | nothing |
| `OttDomain` | `domain` | Codable DTOs mirroring `services/*/contract/api`, `AuthUser` / `AuthTokens`, enums with an `unknown` fallback | Kernel |
| `OttApplication` | `application` | Stores (`SessionStore`, `SocketStore`, `SyncStore`, `LiveController`), the **PORTS** (`AuthPort`, `TokenStorePort`, `SessionGatewayPort`, `ChatAPIPort`, `PeopleAPIPort`, `AdminAPIPort`, `RealtimePort`, `SystemSignalsPort`, `AccessTokenPort`, `CachePort`), `Backoff`, `APIError`, `AuthError` | Domain, Kernel |
| `OttPlatform` | `shared/platform` | Generic I/O: `HTTPTransport` (URLSession), `URLBuilder`, `KeychainStore`, `JSONCoding` | Kernel |
| `OttAdapters` | `adapters/outbound` | Implements the ports: `APIClient` (bearer, refresh once, retry once; all three API ports), `SupabaseAuthAdapter`, `KeychainTokenStore`, `InMemoryTokenStore`, `URLSessionRealtimeAdapter` (WebSocket), `SQLiteCacheAdapter` (system SQLite3, one file per user), `SystemSignalsAdapter` (NWPathMonitor, wake, activation) | Application, Domain, Platform, Kernel |
| `OttAppUI` (folder `Sources/OttApp`) | composition root + UI | `Composition/` wires adapters into stores (`AppComposition`, `LiveController`, `ShellComposition`); `Features/{Auth,Chat,People,Admin}/{Views,ViewModels}`; `Shell/`; `Preview/` fixtures and `SnapshotCatalog` | all of the above |
| `OttApp` (folder `Sources/OttAppMain`) | executable | `OttChatApp.main()` only. UI is a library so `SnapshotTool` can link the same views (SwiftPM does not link one executable into another) | OttAppUI |

Each layer target has feature folders (`Auth/`, `Chat/`, `People/`, `Admin/`, plus `Shared/` or a
technical name where nothing is feature-specific), so the tree reads screaming at every level.
`SnapshotTool` renders view states and depends on the same layers as `OttApp`.

## Shell ports (M5)

Mac-only concerns sit behind ports in `OttApplication` and are implemented in `OttAdapters`:

| Port (application) | Store | Adapter |
|---|---|---|
| `NotificationPort` | `NotificationStore` (+ pure `NotificationRules`) | `UserNotificationsAdapter` |
| `BadgePort` | `BadgeStore` (+ pure `BadgeRules`) | `DockBadgeAdapter` |
| `HotkeyPort` | `HotkeyStore` | `CarbonHotkeyAdapter` (`RegisterEventHotKey`) |
| `LoginItemPort` | `LaunchAtLoginStore` | `SMLoginItemAdapter` (`SMAppService.mainApp`) |
| `ActivationPort` (active, wake) | none: M2 stores subscribe | `ActivationObserver` |
| `TextMessageSenderPort` | `QuickReplyStore` | `APIClient` (extension) |

`NavigationStore` holds the selected conversation. `OttApp/Shell/` has the AppKit glue
(`MainWindowController`, `QuickReplyPresenter`) and `Composition/ShellComposition.swift` wires it.

## The five rules and how each is enforced

| # | Rule (ADR-001) | Here | Enforced by |
|---|---|---|---|
| 1 | `domain` imports nothing but the standard library | `OttDomain` imports only Foundation and `OttKernel` | Target dependencies (Package.swift) + `ArchitectureTests` scans imports |
| 2 | `application` never imports `adapters` | `OttApplication` cannot see `OttAdapters` | Target dependencies: it is a compile error |
| 3 | `adapters` never import each other | The adapters share one target, so the compiler cannot see this | **Convention**, checked by `ArchitectureTests.rule3`: no adapter unit mentions another's type. Shared code goes to `OttPlatform` |
| 4 | No service touches another service's `internal/` | Not applicable inside one client. The equivalent: the app talks to the backend only through `/api/v1`, and to Supabase only to sign in (AGENTS.md rule 5) | `SupabaseAuthAdapter` is the only Supabase caller; everything else is `APIClient` |
| 5 | `application` never imports `shared/platform` | `OttApplication` cannot see `OttPlatform` | Target dependencies: it is a compile error |

Two conventions on top, both checked by `ArchitectureTests`:

- **Views and view models import `OttApplication` and `OttDomain` only.** Only `OttApp/Composition/`
  may import `OttAdapters` or `OttPlatform`. (Same target as the views, so by test, not by compiler.)
- **Ports live in `OttApplication`, never beside their implementation** (D-62). `SessionStore` takes
  `any AuthPort`, `any TokenStorePort`, `any SessionGatewayPort` and `any TimeSource`.

## Tests

| Target | What it proves | Needs |
|---|---|---|
| `OttDomainTests` | Every DTO decodes its fixture and re-encodes to the same JSON (a dropped or renamed field fails); unknown server values do not crash | fixtures |
| `OttApplicationTests` | `SessionStore` transitions against fake ports, no network; `ArchitectureTests` | nothing |
| `OttAdaptersTests` | `APIClient` through a `URLProtocol` stub (bearer, 401, one shared refresh, error mapping), `SupabaseAuthAdapter`, port routes, store plus real adapters. Keychain round trip is opt-in: `OTT_KEYCHAIN_TESTS=1 swift test` | a few fixtures (copies of the domain ones) |

## Realtime, sync and cache (M2)

`LiveController` (bound to `SessionStore` in `AppComposition`) is the only wiring the views need: a user appears, it opens
`Application Support/ott-chat/<userId>.sqlite`, starts `SocketStore` and runs `SyncStore`; sign-out runs its hook, which stops
both and deletes that file. The merge, sync and cursor rules are pure and live in `OttDomain` (`MessageMerge`, `SyncRules`),
ported from `clients/web/src/modules/chat/model/{merge,sync}.ts`. The cursor moves only from a page's `nextSince`.

`ChatMessage` (one struct, `OttDomain/Chat/ChatMessage.swift`) is both what the thread draws and what sync and the cache
exchange: `status` is `.sending`, `.failed` or `.sent`; `sentMessage` gives the `MessageDto` back for the cache. `MessageMerge`
is the one merge (sent keyed by server id, pending by `clientMsgId`; sent replaces pending, stale pending is dropped).

`ChatStore.ingest(from:)` subscribes to `live.socket` and `live.sync`; stores paint from `cachedConversations()` /
`cachedMessages` first and call `live.remember(...)` after REST loads and acknowledged sends. `AppModel` joins the chat store
to the shell: `badge.update` on list changes, `notifications.messageArrived` for live frames from others,
`conversationRead`, and the selection shared with `NavigationStore`. The composer's attach button uses M4's `AttachmentStore`.

## Adding a feature

1. DTO in `OttDomain/<Feature>/`. Add a fixture and a decode test.
2. Port method in `OttApplication/<Feature>/`. Store or use case beside it, tested with a fake port.
3. Implementation in `OttAdapters/<Feature>/` (an extension on `APIClient` for a new route).
4. Views and view models in `OttApp/Features/<Feature>/`, talking to the store only.
5. Wire it in `OttApp/Composition/AppComposition.swift`.
