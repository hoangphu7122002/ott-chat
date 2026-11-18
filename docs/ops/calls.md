# 1-1 voice and video calls — setup, operation, and what is not proven

FR-14 · [D-153](../decisions.md). Read this before turning TURN on, before testing on a phone,
and before telling anyone calls "work".

## What exists

```
 browser A ──ws──▶ API Gateway WS ──▶ chat-ws Lambda ($default) ──▶ browser B      signalling, never stored
     │                                                                  │
     └────────────── WebRTC media, peer to peer (STUN / TURN) ──────────┘            no packet touches AWS
```

| Piece | Where |
|---|---|
| Signalling relay (membership, direct-key, blocks, rate limits) | `services/chat/internal/application/relay-call-signal.ts`, routed by `adapters/inbound/ws/handlers.ts` |
| ICE servers: `GET /api/v1/calls/ice-servers` | `get-ice-servers.ts`, adapter `adapters/outbound/calls/ice-relay.ts` |
| Call log: `POST /api/v1/calls/log` | `log-call.ts` — a `call_ended` system message (D-121) |
| State machine (pure) | `clients/web/src/modules/calls/model/call-machine.ts` |
| Controller, ringtone, tab lease | `clients/web/src/modules/calls/services/` |
| Screens | `clients/web/src/modules/calls/components/` (`CallLayer` is mounted by `RootLayout`) |
| A socket for `make dev` | `tools/dev-server/dev-socket.ts`, on by default, `DEV_WS=0` turns it off |

Both people must have the app **open**. A closed app does not ring (E20, below).

## Configuration

Nothing is required: with no TURN configured, `GET /calls/ice-servers` answers public STUN
(`stun.l.google.com`) and calls between pairs whose NATs allow a direct path connect. Plan for
roughly 15–20 % of pairs (symmetric NAT, corporate firewalls, some mobile carriers) to need a relay.

The chat function reads **one** of these, checked in this order:

| Provider | Environment | Credential |
|---|---|---|
| Cloudflare Realtime TURN | `CALL_CF_TURN_KEY_ID`, `CALL_CF_TURN_API_TOKEN` | minted **per request**, valid `CALL_TURN_TTL_SEC` (default 3600, minimum 60) |
| A TURN server you run (coturn) | `CALL_TURN_URLS` (comma separated), `CALL_TURN_USERNAME`, `CALL_TURN_CREDENTIAL` | the static account, as configured |
| neither | — | STUN only |

A relay that cannot be minted (Cloudflare down, wrong token) degrades to STUN: the call still
starts, and `chat` logs `turn mint failed` without the response body or the token.

### Turning on Cloudflare TURN (a person does this; nothing here does it for you)

1. In the Cloudflare dashboard open **Realtime → TURN** and create a TURN key. Note the **key id** and
   the **API token** it shows once. (Free within a shared 1,000 GB / month with Realtime SFU; then
   $0.05 / GB. A voice call is about 0.02 GB an hour per direction at ~40 kbps.)
2. Write both to SSM, never to git, a `.tfvars` or a GitHub secret (AGENTS rule 4):

   ```bash
   export AWS_PROFILE=workflow-agent-810
   aws ssm put-parameter --type SecureString --overwrite \
     --name /ott-chat/dev/calls-cf-turn-key-id    --value '<key id>'
   aws ssm put-parameter --type SecureString --overwrite \
     --name /ott-chat/dev/calls-cf-turn-api-token --value '<api token>'
   ```
3. In `terraform/live/dev/calls.tf` set `local.calls_turn_provider = "cloudflare"`, read the plan, apply:

   ```bash
   terraform -chdir=terraform/live/dev plan
   terraform -chdir=terraform/live/dev apply
   make deploy-service SERVICE=chat      # the env reaches the function on its next deploy
   ```
4. Check from a signed-in browser (DevTools → Network → `ice-servers`): the answer now has a `turn:`/`turns:`
   entry with a username and credential and `ttlSec: 3600`. Then force a relay — Chrome
   `chrome://webrtc-internals`, or a call from a phone on cellular to a laptop on a corporate network —
   and look for a candidate pair of type `relay`.

   *The Cloudflare request and answer shape (`POST …/v1/turn/keys/<id>/credentials/generate`,
   `{ iceServers: { urls, username, credential } }`) is implemented from its documentation and tested against
   a fake. It has not been run against the live API.*

**The risk of a static credential.** The `static` provider hands **the same long-lived username and credential to every
authenticated user** who asks `GET /calls/ice-servers`, and the secret sits in three places: SSM, the chat Lambda's
**environment**, and **Terraform state** (a data source's value lands in state; the bucket is private, versioned and
encrypted, but it is a secret in more than one place — `infrastructure` skill, "Secrets"). Anyone with an account can
read it from the network tab and relay their own traffic through your server for as long as the account lives; rotating
it is an SSM write, an apply and a deploy. Cloudflare's per-request, expiring credential does not have these properties,
which is why it is the default recommendation and `static` exists for a server you already run.

For a static server, write `calls-turn-urls`, `calls-turn-username`, `calls-turn-credential` the same way and set
`local.calls_turn_provider = "static"`. Do **not** run coturn on AWS to get one: an instance, an IPv4 address and an open
UDP range are $5–9 a month (NFR-16) and a new public port (AGENTS rule 1 spirit).

## Limits (D-148)

| Rule | Default | Counted |
|---|---|---|
| `chat.callFrame` | 150 / 10 s per **connection** | in-process, on the socket |
| `chat.callInvite` | 6 / min per **user** | in-process, on the socket |
| `chat.callLog` | 120 / h per user | `chat.rate_counters` |
| `chat.callIceServers` | 120 / h per user | `chat.rate_counters` |

They are in `terraform/config/limits` and reach the functions as `RATE_LIMITS`.

**What the socket limits are, and are not.** `chat.callFrame` and `chat.callInvite` are counted **in the memory of one
Lambda container** (D-148's frame-guard convention: a network call per ICE candidate would cost more than the flood it
stops). Two containers each keep their own count, and a cold container starts at zero, so a determined client can get
past them by spreading frames across connections. They stop a loop and a clumsy script, not an attacker. **The real
backstop is API Gateway's throttle on the WebSocket stage's `$default` route** (`terraform/config/limits`
`edge.websocket`, 50 req/s with burst 100, **all callers together**), which bounds Lambda concurrency and the bill
whatever any container thinks. A candidate burst is ~20–40 frames a side per call, so ~one call's setup per second per
side is what that bucket carries; many simultaneous call setups would throttle each other, at which point the number is
what to raise. The HTTP routes are throttled the same way (`edge.routes`: `GET /calls/ice-servers`, `POST /calls/log`,
5 req/s, burst 10).

**The route cache lags a block or a leave by up to 60 s.** A signal that finds its route cached skips the membership and
block reads (`CallRouteCache`), so a person blocked or removed in the middle of a call can keep signalling inside a warm
container for up to a minute. A new `invite`, and any signal that finds no cached route (a cold container, a minute
later), is checked in full — for **every** kind, not only `invite`. Accepted: it bounds the reads one call costs
(D-145), and it only extends a call that was already allowed.

## Running it locally

`make dev` used to have no WebSocket. The dev server now answers `/ws` with the Lambda's own `createHandler`
(in-memory connections, so two checkouts never see each other's sockets) unless started with `DEV_WS=0`:

```bash
make dev-api                   # API on API_PORT (default 3000), socket included
make dev-web                   # Vite proxies /api and /ws to it
```

Calls need an HTTPS origin or `http://localhost`; a LAN IP over plain HTTP has no `getUserMedia`.

### The Playwright spec

`tests/e2e/calls.spec.ts` runs two browser contexts with Chromium's fake devices
(`--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`): ring → accept → connected → hang up → the call log
line. It needs the dev socket (default on). **It fails — it does not skip — when `/ws` does not answer** (an old dev server, or `DEV_WS=0`), unless `DEV_WS=0` is set in the test's own environment, which is the explicit opt-out. To run it without touching the usual
ports or database:

```bash
PORT=3300 CHAT_DATABASE_URL=… DATABASE_URL=… pnpm dev                       # your own API
VITE_PORT=5300 VITE_API_TARGET=http://127.0.0.1:3300 pnpm --filter @ott/web dev
PLAYWRIGHT_BASE_URL=http://localhost:5300 pnpm exec playwright test tests/e2e/calls.spec.ts
```

(Kill only the processes you started.)

## Android and iOS shells: changes needed, **not made**

`clients/mobile` is Capacitor. Nothing below is verified on a device.

**Android** — `clients/mobile/android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<uses-feature android:name="android.hardware.camera" android:required="false" />
<uses-feature android:name="android.hardware.microphone" android:required="false" />
```

and the WebView must grant `getUserMedia`: Capacitor's `BridgeWebChromeClient` handles `onPermissionRequest` in recent
versions (it asks for the runtime permission, then grants), but **confirm in the installed Capacitor 8** with a real call;
if it does not, override `onPermissionRequest` in `MainActivity`. Keep `server.androidScheme: 'https'`
(already set): `getUserMedia` needs a secure context, and a live-reload `http://<LAN IP>` origin has none.

Also for a call that survives the screen turning off or the app being backgrounded: a **foreground service** of type
`microphone` (and `camera`), `FOREGROUND_SERVICE_MICROPHONE` / `FOREGROUND_SERVICE_CAMERA` on Android 14, and audio focus /
`MODE_IN_COMMUNICATION` through a small native plugin. A WebView's JS and microphone are throttled in the background. v1
does not do this: a call on Android works while the app is in the foreground.

**iOS** — `Info.plist`: `NSCameraUsageDescription`, `NSMicrophoneUsageDescription`. `getUserMedia` works in WKWebView from
iOS 14.3; the audio stops when the app is suspended unless the VoIP/audio background mode and CallKit are used, which a
WebView alone cannot do.

## Account deletion and the call log

A deleted account's `call_ended` lines **stay** (D-147: "what the account said is kept, under *Deleted user*"). Erasure
retracts only messages that carry a file (`retractAttachments`) and soft-deletes memberships; it never touches a system
message. The line holds `actorId` (the caller's id) and nothing else personal — no name, no number — and the name a reader
resolves for that id is the scrubbed `Deleted user`. So the other person keeps "Voice call, 3:12" in their history and the
payload names nobody. Proven by `services/chat/tests/integration/calls.test.ts` ("account deletion and the call log"); the
same is true of every other system message.

## Deferred: E20 — ringing a closed app

v1 signals over a WebSocket the **open** app holds. When the app is closed there is no socket, so no ring. The work, none of it
started:

- Android: an FCM **high-priority data** message (not a notification block) to wake the app, a full-screen-intent
  notification with Accept / Decline (`USE_FULL_SCREEN_INTENT`, restricted on Android 14+ to calling apps; `POST_NOTIFICATIONS`
  on 13+), ideally Jetpack Core-Telecom.
- iOS: **VoIP push (PushKit) plus CallKit**, with `reportNewIncomingCall` on *every* push or the app is killed; needs an APNs
  VoIP key and a native plugin (the Capacitor push plugin delivers ordinary pushes only).
- Server: a device-token registry (feature-gaps §6 — a new trust boundary), and the `invite` handler deciding "no socket →
  push" instead of `unavailable: offline`.
- Web desktop: a service-worker Web Push notification can *show* a call but cannot ring one.

Until then the caller is told **"Not available right now. They need the app open to get calls."** and the thread gets a
*Missed call* line.

## What is **not** verified

| Not verified | Why it matters | How to verify |
|---|---|---|
| Real NAT traversal, TURN relaying | the ~15–20 % case; nothing here ran past loopback | two networks; `chrome://webrtc-internals` shows a `relay` pair |
| The Cloudflare mint against the live API | shape implemented from its docs | step 4 above |
| Firefox, Safari, iOS Safari | only Chromium with fake devices ran | manual; WebKit has no fake-device flag |
| Capacitor WebView camera/microphone on Android | manifest, `onPermissionRequest`, secure context | a device or emulator |
| Echo cancellation, audio quality, bandwidth | fake devices play a beep | a real call with two people |
| A call surviving the app in the background | WebView throttling, no foreground service | a device |
| Call duration accuracy | the **caller's** clock writes it; the server does not check | by design (D-153) |
| ICE restart after a failed connection | not built: a `failed` state ends the call | — |

## When it misbehaves

| Symptom | Cause |
|---|---|
| The call buttons are greyed out | the chat socket is not open (`connection` banner), or this tab is already in a call |
| Dial, "Not available right now" at once | the other person has no open socket (v1), or the connections table does not list them |
| Rings, accepts, never connects, ends "The connection was lost" after 30 s | no direct path and no TURN: configure a relay |
| "Allow microphone access in your browser" | permission denied in the browser or the OS; not a server problem |
| Local `/ws` refused, call buttons greyed | the dev server is older than D-153, or was started with `DEV_WS=0` |
| Calls hang for the Lambda's whole timeout when logging | a block check on the pool inside a transaction (`max: 1`): use `GroupStores.blocks` (D-153 §6) |
