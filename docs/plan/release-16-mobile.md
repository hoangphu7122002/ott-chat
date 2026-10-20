# Plan — Release #16: mobile (Android via Capacitor, iOS via Swift)

**Decision (lead, 2026-10-19).**
- Keep the **Mac app native in Swift** (release #15), and extend the same Swift core to **iOS**.
- **Android = Capacitor wrapping `clients/web`.**
- No React Native: one web UI serves both web and Android, and one Swift core serves macOS and iOS.

**Machine today:** no Java, no Android SDK, no Xcode. Agents scaffold, configure and test what they can. The native builds need these manual installs:
- Android: `brew install --cask temurin@21 android-commandlinetools` (Capacitor 8 needs JDK 21, not 17), then `sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"`, and set `ANDROID_HOME`.
- iOS: install Xcode from the App Store (free), then `sudo xcode-select -s /Applications/Xcode.app`.

## 1. Tickets (agent team)

| # | Ticket | Model / effort | Owns |
|---|---|---|---|
| **K1** | **Capacitor shell, `clients/mobile`.**<br>• Package `@ott/mobile` with `capacitor.config.ts`: appId `vn.phufamily.ottchat`, `webDir` = `../web/dist`, `androidScheme: https`.<br>• Android platform scaffold (`npx cap add android`, if possible without the SDK; otherwise the config and docs).<br>• Scripts: `mobile:build` (build web with `VITE_API_BASE_URL=https://chat.phufamily.com/api/v1` plus the WS URL, then `cap sync`), and `mobile:android`.<br>• Makefile targets.<br>• README with the manual install steps. | sonnet / high | `clients/mobile/**`, Makefile `mobile-*` |
| **K2** | **Web changes so the app works as a native shell.** Platform adapters behind the existing service seams:<br>• token storage via `@capacitor/preferences`, and a secure-storage plugin if available, instead of `localStorage` when `Capacitor.isNativePlatform()`;<br>• hardware back button routed to router history;<br>• status bar and safe-area insets;<br>• deep link `ottchat://` (or an app link on chat.phufamily.com) to a conversation;<br>• file picker and camera via an `<input>` fallback;<br>• no behaviour change on the web.<br>Unit tests for the platform switch. | sonnet / high | `clients/web/src/shared/platform/**` (new), the minimal wiring in auth/token storage and the router |
| **K3** | **CORS for native origins (infra).**<br>• API Gateway HTTP API `cors_configuration`: allow `https://localhost` and `capacitor://localhost` only, methods GET/POST/PATCH/PUT/DELETE/OPTIONS, headers authorization and content-type, max-age 600.<br>• The CloudFront `/api/v1/*` behaviour forwards `Origin` and allows OPTIONS.<br>• The WS endpoint gets an Origin allow-list check if the server inspects Origin.<br>• Write `terraform validate` and plan notes; **main applies**. | sonnet / medium | `terraform/modules/http-api`, `terraform/modules/frontend` (api behaviour), `terraform/live/dev` |
| **I0** | **Swift core goes multiplatform.**<br>• `Package.swift` platforms gain `.iOS(.v17)`.<br>• Guard AppKit-only adapters (Dock, Carbon hotkey, SMAppService, NSPanel) with `#if os(macOS)`.<br>• Keep OttKernel, OttDomain, OttApplication, OttPlatform and most of OttAdapters platform-neutral.<br>• Add an `ARCHITECTURE.md` section on the iOS target to come.<br>• The macOS build and tests must stay green; the iOS build is verified once Xcode exists. | sonnet / medium | `clients/macos/Package.swift`, `#if` guards in adapters, docs |
| **I1** | **iOS app target** (after Xcode is installed): a SwiftUI `OttiOS` reusing the stores and chat views, plus an XcodeGen or `xcodebuild` script. | sonnet / high | later |
| **QA** | Evaluator.<br>• Web QA suite unchanged: `make test-e2e-qa` slice.<br>• `cap sync` succeeds.<br>• **After the manual installs:** the APK installs on an emulator; sign in as cac@ / 07122002; send and receive; reconnect after airplane mode. | haiku / low runs, sonnet / medium judging | — |

## 2. Done means

1. `make mobile-build` produces a synced Capacitor project, with the web built against the dev API.
2. After the manual install, `make mobile-android` builds a debug APK, and on an emulator the app signs in, lists conversations, sends and receives in real time.
3. Web behaviour is unchanged: the QA baseline holds.
4. CORS allows only the two native origins, and a request from any other origin is refused.
5. The Swift core builds for macOS with the iOS platform declared, with no AppKit in shared layers.

## 3. Cost

$0. No new always-on resources. A Google Play developer account costs $25 once, and only if the app is published.
