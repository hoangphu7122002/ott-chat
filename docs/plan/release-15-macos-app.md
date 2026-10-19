# Plan — Release #15: native macOS chat app (Swift)

**Why.** FR-1.8 and NFR-11 ask for a packaged app that keeps its refresh token in OS secure storage. The web client already covers the screens. This app is a second client of the **same** `/api/v1` and WebSocket, with no new backend.

**Toolchain fact (this machine).** Swift 6.1, Command Line Tools only (no Xcode), macOS 15.5, and **no code-signing identity**. Everything builds from the terminal with SwiftPM.

## 0. Rules learned from the MeetingNotes app (apply from day one)

| # | Rule | Why |
|---|---|---|
| L1 | **SwiftPM (`Package.swift`) + `scripts/macos/bundle.sh`** builds the `.app`. Never open Xcode. | Terminal-only, so agents can build it. |
| L2 | `Info.plist` is complete from the first commit: `CFBundleIdentifier=vn.phufamily.ottchat` (**never changes**), `CFBundleURLTypes` (`ottchat://` for magic links and deep links), `NSUserNotificationsUsageDescription`. Add `NSMicrophoneUsageDescription` only when voice notes land. | Missing keys crash, or the app never prompts. |
| L3 | **Sign every build with one self-signed certificate** ("ott-chat Dev"), created once by `scripts/macos/make-cert.sh`. Never ad-hoc (`-s -`). | Ad-hoc rebuilds make macOS forget TCC grants **and Keychain item access**, so the refresh token is lost on every build. |
| L4 | No program grants permissions. The app can only *open* the settings page (`x-apple.systempreferences:…`). | Saves time debugging. |
| L5 | **The menu bar is optional.** The main window plus a Dock icon is the primary UI. Any quick-reply panel is an `NSPanel` (`.nonactivatingPanel`, `collectionBehavior` covering full-screen). | On a notched MacBook, menu bar icons get hidden. |
| L6 | Recompute the `NSHostingView` size from `fittingSize` on every state change. | Otherwise text is clipped. |
| L7 | **Agents can't see the screen.** Every view state renders to PNG with `ImageRenderer` (`swift run SnapshotTool`), and the agent looks at the PNGs before it says "done". | Visual QA without a human. |
| L8 | Global hotkey via `RegisterEventHotKey` (Carbon); launch at login via `SMAppService.mainApp`. | No Accessibility permission needed. |
| L9 | **Event-driven, never polling:** WebSocket push, plus `/sync` on reconnect, wake and app activation. Redraw only what is visible, at most 15 fps for any animation. | Don't drag the machine down. |
| L10 | **One state store per concern**, as explicit enums. Session: `signedOut / signingIn / signedIn / refreshing / error`. Socket: `disconnected / connecting / open / backoff`. Buttons enable from state. | Impossible states can't happen, and the stores are testable. |
| L11 | Swift handles only the UI, network, Keychain and notifications. Heavy work belongs to the server or a child process. | Keeps the Swift side small and testable. |

## 0b. Architecture: ADR-001 in Swift

SwiftPM **targets are the boundaries**, so the compiler enforces ADR-001's rules:
- `OttKernel`: pure helpers.
- `OttDomain`: DTOs, entities and rules; Foundation only (rule 1).
- `OttApplication`: use cases and stores, plus the **port protocols** (D-62). It imports neither adapters nor platform (rules 2 and 5).
- `OttPlatform`: generic I/O.
- `OttAdapters`: implements the ports; adapters never call each other (rule 3).
- `OttApp` / `OttAdmin`: composition root and SwiftUI, organized as screaming feature folders (`Features/Chat`, `Features/Auth`…).

The details are in `clients/macos/ARCHITECTURE.md`.

## 1. Shape

```
clients/macos/
  Package.swift                 # targets: OttCore (lib), OttApp (exe), SnapshotTool (exe), tests
  Sources/OttCore/              # no AppKit: Codable DTOs, API client, socket, stores, sync merge
  Sources/OttApp/               # SwiftUI + AppKit glue (window, Dock, notifications, hotkey)
  Sources/SnapshotTool/         # renders every view state to PNG (L7)
  Resources/Info.plist
  Tests/OttCoreTests/           # contract fixtures, stores, sync merge
scripts/macos/{make-cert.sh,bundle.sh,run.sh}
```

- **Contract parity, without codegen.** Swift `Codable` structs mirror `services/*/contract/api/*.ts`. A fixture test decodes JSON samples captured from the real API (`Tests/Fixtures/*.json`), so a DTO change breaks a test rather than the app.
- **Auth:** Supabase password grant (the only direct Supabase call, AGENTS.md). Tokens are stored in the **Keychain** (`kSecClassGenericPassword`, this app only). Refresh is serialized, so there is never more than one refresh in flight.
- **Data:** an in-memory store, plus an SQLite cache per user (the D-119 idea; GRDB or plain SQLite3), wiped on sign-out. Use `/api/v1/sync` with a cursor.
- **Media:** presigned POST upload. Download via the signed CloudFront URL; `Content-Disposition` already carries the filename (QA-7).

## 2. Tickets (agent team; model and effort per ticket)

| # | Ticket | Model / effort | Depends on |
|---|---|---|---|
| **T0** | Seam (main): this plan, `Package.swift` skeleton, Info.plist, the DTO list to mirror, captured JSON fixtures | opus / high (planning) | none |
| **M0** | Packaging: `make-cert.sh` (self-signed identity in the login keychain, idempotent), `bundle.sh` (build, `.app`, sign with that identity, verify `codesign -dv`), `run.sh`, Makefile `mac-build` / `mac-run`. The proof is that a rebuild keeps a Keychain item | sonnet / medium | T0 |
| **M1** | OttCore networking: API client (bearer, 401 → refresh → retry once), Supabase sign-in, Keychain token store, the Session state machine (L10), DTOs and fixture tests | sonnet / high | T0 |
| **M2** | Realtime and sync: `URLSessionWebSocketTask` client with backoff, the Socket state machine, `/sync` merge (the same rules as `clients/web/src/modules/chat/model/sync.ts`), SQLite cache, sign-out wipe | sonnet / high | M1 |
| **M3** | UI v1: sign-in, conversation list, thread (runs, receipts, system lines, the same rules as the web `model/`), composer with optimistic send (`clientMsgId`), reactions, retract. Every state must be snapshot-able (L7) | sonnet / high | M1 (M2 for live) |
| **M4** | Media and profile: pick a file or image, presigned upload, image/video/doc rendering, download, avatar | sonnet / medium | M3 |
| **M5** | Mac polish: notifications (`UserNotifications`, tap opens the thread), Dock badge = unread, global hotkey (L8), launch at login (L8), optional quick-reply `NSPanel` (L5/L6) | sonnet / medium | M3 |
| **QA** | Evaluator: run `swift test` and `SnapshotTool`, look at every PNG, smoke against dev (sign in as cac@, send, receive, reconnect, sign out, wipe). It judges against §3 only | haiku / low for runs; sonnet / medium for judging | each merge |
| **Review** | Final review of the full diff (concurrency, Keychain, token handling) | opus / high | before release |

Parallelism: M0 and M1 run together after T0, then M2 and M3 together. Ownership: everything lives under `clients/macos/` and `scripts/macos/`, so web and services are never touched.

## 2b. Admin app (web-admin parity, same package)

A second executable target **`OttAdmin`** (bundle id `vn.phufamily.ottchat.admin`, same self-signed identity) reuses `OttCore`: the API client, Keychain session and DTOs. It mirrors `clients/admin`:
- **Guard:** `GET /api/v1/admin/me`. A 403 gives a "not an admin" screen with Sign out.
- **Dashboard:** the six system figures (`/api/v1/analytics/*`). Charts use Swift Charts, which needs no dependency.
- **Users:** `/analytics/admin/by-user`, with range and Load more.
- **Accounts:** `/admin/users`, with search, lock and unlock (409 handled), and actions hidden for admins and for self.
- **Moderation:** `/admin/moderation`.

| # | Ticket | Model / effort | Depends on |
|---|---|---|---|
| **A1** | OttAdmin target, guard, Dashboard and Users, with every state snapshot-able (L7) | sonnet / high | M1 |
| **A2** | Accounts and Moderation (lock dialog, confirm, status line) | sonnet / medium | A1 |

Admin done means: an admin (phu@) sees all four sections with correct data from dev; cac@ sees "not an admin"; and lock then unlock of a test user works.

## 3. Done means

1. `make mac-build` from a clean clone produces a signed `.app`. A rebuild keeps the Keychain token, so there is no re-login after a rebuild.
2. Sign in as a dev user, see the conversation list and thread, and send and receive in real time with the web client open side by side.
3. Kill the network for 30 seconds: the socket goes to backoff, then reconnects, and `/sync` fills the gap with no duplicate and no full refetch.
4. Sign out: the Keychain item and the SQLite cache are gone, and the next user sees nothing of the first.
5. Every view state has a snapshot PNG, and the evaluator has looked at all of them.
6. A notification arrives when the app is in the background, and tapping it opens that thread.

## 4. Not now

Mobile (iOS) target, voice notes (mic), calls, distribution outside this machine (would need an Apple Developer ID at $99 a year and notarization), and App Store.

## 5. Cost

$0. No new AWS resources, and the same API. The only paid step is optional: Developer ID plus notarization, if the app ever ships to other Macs.
