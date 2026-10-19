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
| `OttComposition` | composition root (shared) | `ClientComposition` / `AdminComposition`: adapters wired into stores, backend settings from environment | Application, Domain, Kernel, Adapters, Platform |
| `OttAppUI` (folder `Sources/OttApp`) | composition root + UI | `Composition/` wires adapters into stores (`AppComposition`, `LiveController`, `ShellComposition`); `Features/{Auth,Chat,People,Admin}/{Views,ViewModels}`; `Shell/`; `Preview/` fixtures and `SnapshotCatalog` | all of the above |
| `OttApp` (folder `Sources/OttAppMain`) | executable | `OttChatApp.main()` only. UI is a library so `SnapshotTool` can link the same views (SwiftPM does not link one executable into another) | OttAppUI |
| `OttAdminUI` | admin views | SwiftUI views of the admin app (Dashboard, Users, Accounts, Moderation, sign-in, guard screens) | Application, Domain, Kernel |
| `OttAdmin` | admin app root | `@main`, launch, hands wired stores to `OttAdminUI`; `Resources/AdminInfo.plist` | Application, Kernel, Composition, AdminUI |

Each layer target has feature folders (`Auth/`, `Chat/`, `People/`, `Admin/`, plus `Shared/` or a
technical name where nothing is feature-specific), so the tree reads screaming at every level.
`AdminSnapshotTool` renders every admin state to `build/snapshots/admin-*.png` through `NSHostingView` with fake ports
(`cd clients/macos && swift run AdminSnapshotTool`). `SnapshotTool` renders view states and depends on the same layers as `OttApp`.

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

## iOS target (release #16, I1)

I0 made the package multiplatform (`.macOS(.v14)`, `.iOS(.v17)`). The iOS app target itself is I1 and
**needs Xcode** (an `.xcodeproj` / app bundle); this machine has none, so only macOS is built here.

- **Shared (compiles for iOS):** `OttKernel`, `OttDomain`, `OttApplication` (stores, ports),
  `OttPlatform` (URLSession, Keychain, ImageIO/CoreGraphics, AVFoundation; never NSImage), and the
  portable adapters (`APIClient`, `SupabaseAuthAdapter`, token stores, `UserNotificationsAdapter`).
- **macOS-only, behind `#if os(macOS)` with a no-op `#else` of the same name:** `DockBadgeAdapter`
  (AppKit), `CarbonHotkeyAdapter` (Carbon), `SMLoginItemAdapter` (ServiceManagement),
  `ActivationObserver` (AppKit/NSWorkspace). The composition compiles per platform.
- **macOS-only target:** `OttApp` (AppKit shell, quick-reply panel) and `SnapshotTool`. I1 adds an iOS
  app target beside it.
- **Check without Xcode:** `ArchitectureTests.sharedLayersImportNoMacOnlyFrameworkOutsideMacGuard`
  fails if a shared layer imports AppKit, Carbon or ServiceManagement outside `#if os(macOS)`.

## The five rules and how each is enforced

Two mechanisms, and only these two:

- **Compiler.** A target can import only what `Package.swift` lists for it. SwiftPM alone does not
  guarantee that (modules built for another target sit in the same build directory and an unlisted
  import can still resolve), so **every `swift build` and `swift test` here passes
  `--explicit-target-dependency-import-check error`**: an import of an undeclared target fails the
  build. It is set in `make mac-test` (Makefile) and in `scripts/macos/bundle.sh`, which is what
  `make mac-build`, `make mac-run` and `scripts/macos/check-signature-stable.sh` run. A hand-typed
  `swift build` without the flag does not enforce it; the `ArchitectureTests` import scan below
  still catches the same imports in `make mac-test`.
- **`ArchitectureTests`** (in `OttApplicationTests`). Scans the source tree. Its import regex is
  `^\s*(?:@\w+\s+)*(?:public|package|internal|fileprivate|private)?\s*import\s+(\w+)` (plus the
  optional `struct`/`func`/... kind word), so `@testable`, `@_exported`, `@preconcurrency` and
  access-level imports all count; `importScannerSeesEveryFormOfImport` pins this.

| # | Rule (ADR-001) | Here | Enforced by |
|---|---|---|---|
| 1 | `domain` imports nothing but the standard library | `OttDomain` imports only Foundation and `OttKernel` | Compiler (target dependencies + the import check) **and** `ArchitectureTests.rule1_domainImportsOnlyFoundationAndKernel` |
| 2 | `application` never imports `adapters` | `OttApplication` cannot see `OttAdapters` | Compiler (not a dependency; the import check closes the build-directory hole) **and** `ArchitectureTests.rules2and5_...` |
| 3 | `adapters` never import each other | The adapters share one target, so the compiler cannot see this | **Test only**: `ArchitectureTests.rule3_*`. It enumerates **every** file under `Sources/OttAdapters`; each must belong to exactly one unit in `ArchitectureTests.adapterUnits` (a new file that no unit claims fails `rule3_everyAdapterFileBelongsToAUnit`), and no unit's files may mention another unit's name. Shared code goes to `OttPlatform` |
| 4 | No service touches another service's `internal/` | Not applicable inside one client. The equivalent: the app talks to the backend only through `/api/v1`, and to Supabase only to sign in (AGENTS.md rule 5) | **Convention** (no automated check): `SupabaseAuthAdapter` is the only Supabase caller; everything else is `APIClient` |
| 5 | `application` never imports `shared/platform` | `OttApplication` cannot see `OttPlatform` | Compiler (same as rule 2) **and** `ArchitectureTests.rules2and5_...` |

Two conventions on top, both checked by `ArchitectureTests` only (same target as the views, so the
compiler cannot help):

- **Views and view models import `OttApplication` and `OttDomain` only.** Only `OttApp/Composition/`
  may import `OttAdapters` or `OttPlatform` (`onlyCompositionImportsAdaptersOrPlatform`).
- **Ports live in `OttApplication`, never beside their implementation** (D-62). `SessionStore` takes
  `any AuthPort`, `any TokenStorePort`, `any SessionGatewayPort` and `any TimeSource`. Not checked
  automatically; review catches it.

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
