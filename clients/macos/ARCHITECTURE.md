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
| `OttApplication` | `application` | Stores (`SessionStore`), the **PORTS** (`AuthPort`, `TokenStorePort`, `SessionGatewayPort`, `ChatAPIPort`, `PeopleAPIPort`, `AdminAPIPort`), `APIError`, `AuthError` | Domain, Kernel |
| `OttPlatform` | `shared/platform` | Generic I/O: `HTTPTransport` (URLSession), `URLBuilder`, `KeychainStore`, `JSONCoding` | Kernel |
| `OttAdapters` | `adapters/outbound` | Implements the ports: `APIClient` (bearer, refresh once, retry once; all three API ports), `SupabaseAuthAdapter`, `KeychainTokenStore`, `InMemoryTokenStore` | Application, Domain, Platform, Kernel |
| `OttApp` | composition root + UI | `Composition/` wires adapters into stores; `Features/{Auth,Chat,People,Admin}/{Views,ViewModels}` | all of the above |

Each layer target has feature folders (`Auth/`, `Chat/`, `People/`, `Admin/`, plus `Shared/` or a
technical name where nothing is feature-specific), so the tree reads screaming at every level.
`SnapshotTool` renders view states and depends on the same layers as `OttApp`.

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

## Adding a feature

1. DTO in `OttDomain/<Feature>/`. Add a fixture and a decode test.
2. Port method in `OttApplication/<Feature>/`. Store or use case beside it, tested with a fake port.
3. Implementation in `OttAdapters/<Feature>/` (an extension on `APIClient` for a new route).
4. Views and view models in `OttApp/Features/<Feature>/`, talking to the store only.
5. Wire it in `OttApp/Composition/AppComposition.swift`.
