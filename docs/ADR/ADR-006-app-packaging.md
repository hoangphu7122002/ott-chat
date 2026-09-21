# ADR-006 — App packaging: Tauri desktop only

**Status:** Accepted · 2026-09-21 · **Topic:** B-6 · **Decision ids:** D-94…D-97
**Related:** D-98 (no custom domain) · **Decision log:** [`../decisions.md`](../decisions.md)

## Context
The plan is one React codebase shipped three ways: browser, desktop via Tauri, Android via
Capacitor. Both wrappers take the same `dist/` and put it in a native shell around a webview;
no code is rewritten.

A concern was raised and overruled: **the brief accepts *"mobile or web"* and the team chose
web, so a packaged app earns no marks**, while weeks 10–11 are the report and freeze weeks. The
decision to build it during the course stands; the scope is bounded instead.

## Decision

**One platform: Tauri desktop.** Capacitor/Android is deferred (D-94).

**Build locally first; CI for app builds is optional and comes last** (D-95).

**The app is a second build of the same source with different environment variables** (D-96):
the web builds with a relative API path, the app with an absolute one. **Any hardcoded path in
the frontend makes the app call itself and 404.**

**`TokenStorage` is a port in `clients/web`, implemented per platform** (D-97) — `localStorage`
on the web, the secure-store plugin under Tauri. Roughly twenty lines, free now and painful to
retrofit once the frontend is written. **Done in week 9**, before packaging starts.

```
 Week 9   ~2h    TokenStorage port · absolute-URL build variables
 Week 10         Tauri shell → pnpm tauri dev → pnpm tauri build → .dmg
 Week 11         optional: tag-triggered CI job pushing the installer to S3 /downloads/
```

## Consequences
**Positive.** Tauri builds **on the developer's own machine, on the same OS**, so the fix cycle
is minutes rather than CI pushes. Most of the work was already done by earlier decisions: `/v1/`
in every path, the API URL as a build variable, the CORS allowlist, `/downloads/*` as its own
CloudFront behavior, and shells that contain no logic.

**Negative.** The binary hardcodes the CloudFront distribution URL (D-98), so recreating the
distribution breaks every installed copy — acceptable because every copy is on the team's own
machines, and re-pointing is a rebuild, not a code change.

## The five failures to expect, in order of likelihood
| | Symptom | Cause |
|---|---|---|
| 1 | blank window | asset paths — the web build assumes `/`, the app loads from `tauri://` |
| 2 | API calls blocked, CORS error | the origin is `tauri://localhost` and must be allowlisted |
| 3 | session lost on restart | webview `localStorage` can be cleared — this is what D-97 exists for |
| 4 | WebSocket will not connect | the app needs an absolute `wss://` URL; a relative one only works in a browser |
| 5 | macOS: *"the app is damaged and can't be opened"* | Gatekeeper, because it is unsigned |

**Failure 5 is the demo-day risk: it cannot be reproduced on the machine that built the app.**
Test on someone else's machine, and put the workaround in the README.

## Alternatives considered
| | Why rejected |
|---|---|
| Capacitor/Android first | demos better for a messenger, but adds the Android SDK, Gradle, JDK, an emulator or device, webview version differences and the cleartext-traffic policy — four more toolchains that can fail, in the two busiest weeks, for someone who has never packaged an app |
| Both platforms | the same risk, doubled |
| Build only after grading | recommended and overruled; the schedule above is the bounded version |
| Native Swift / Kotlin clients | not alternatives to React but additions — each multiplies the client work. Deferred, and the backend would not change |

## Course mapping
Ch1 First Law — the trade-off is named in both directions · Ch4 §4.2 fallacy #8 (the network is
not homogeneous): three client runtimes behave differently, and discovering that CORS applies to
webviews is what forced the decisions this ADR depends on.
