# Group call plan (deferred, noted 2026-11-21)

Status: **not built.** The owner said group calls are not needed yet. 1-1 calls (WebRTC, signaling relay in
`relay-call-signal.ts`, Cloudflare TURN, call log as a system message) stay as they are. This note keeps the
options and the SFU plan so the work can start later without re-deriving them. Prices and Cloudflare endpoint
names below are from memory and **unverified**: check the current docs and pricing before building.

## Options (decided order: mesh voice, then mesh video, SFU only when a call needs more than 4 people)

| Option | People | Cost | Effort | Fit |
|---|---|---|---|---|
| 1 Mesh (every pair connects directly) | 3-4 video, 6 voice | ~$0 | low, reuses 1-1 code | **first** |
| 2 SFU on Cloudflare Realtime | 10+ | low, per GB after a free tier | high | later |
| 3 Managed SaaS (LiveKit Cloud, Daily, 100ms, Twilio, Chime SDK) | 10+ | free tier, then paid | low-medium | if speed matters |
| 4 Self-hosted SFU started on demand (Fargate Spot / EC2) | 10+ | per hour | very high, needs VPC and UDP | no (breaks no-VPC, $0) |
| 5 MCU (server mixes video) | many | high CPU | high | no |
| 6 Hybrid (mesh up to 4, SFU above) | both | low | very high | not yet |
| 7 Voice-only group | 6-8 | ~$0 | very low | good first step |

Why mesh costs more per person: with N people each one **sends N-1 streams** and receives N-1. An SFU cuts the
sending to 1 stream; receiving stays N-1 (it forwards, it does not mix).

## SFU plan (Cloudflare Realtime), when it is needed

Actors: caller, joiner, chat-ws relay, a new SFU Lambda (holds the API secret in SSM, never in the browser),
Cloudflare SFU, DynamoDB room state (TTL).

1. **Call**: `POST /calls {conversationId}` creates the room and the caller's Cloudflare session
   (`sessions/new`); the relay rings every member (group ring, first answer no longer ends the ring: D-157 is a 1-1 rule).
2. **Publish**: the caller opens one peer connection to Cloudflare and pushes its tracks (`tracks/new`, local,
   named mic and cam); the Lambda stores `participants[{userId, sessionId, tracks[]}]` in the room.
3. **Join**: the joiner gets its own session, pushes its tracks, then **pulls** each existing participant's
   tracks (`tracks/new`, remote, by session id and track name) and answers the renegotiation (`renegotiate`).
4. **Notify**: the relay tells everyone "X joined with tracks"; each existing member pulls the new tracks.
5. **In call**: media goes member <-> SFU only. Mute and camera toggles change the member's own track and are
   announced over the relay.
6. **Drop**: Cloudflare reports a lost track or the socket is gone for ~2 minutes: mark the member as left, tell
   the room, everyone closes that member's tracks.
7. **Leave and end**: `leave` closes the member's tracks (`tracks/close`); the last one out closes the room; the
   caller (or last person) writes one system message such as "Group call, 12 min, 3 people".

## Work list (agent-sized, about 3-5 days for the SFU)
- Room model and API (create, join, leave), DynamoDB table with TTL, contract and tests.
- SFU Lambda proxying Cloudflare (session, tracks, renegotiate, close), secret in SSM, route limits.
- Web and Android client: one publish connection plus one pull per remote track; renegotiation handling; grid UI;
  active speaker; per-member mute and camera state.
- Group ring for all members, call log for groups, **push for incoming calls when the app is closed** (not built
  even for 1-1 yet; do it first).
- Cap and cost guard: max participants per room, max call minutes, an alert on Cloudflare egress.

## Open risks
- Real cost past the free tier and track-per-room limits (check).
- NAT-hostile networks fall back to TURN: more bandwidth and latency; not measured.
- The friend's tablet has no Google Play Services; behaviour with several streams is unknown.
- Phones: battery and heat with 3 incoming video streams.

## Mesh first (the recommended start)
Room = list of members in DynamoDB; `join` and `leave` signals; each joiner connects to every member already in
the room (offer, answer, ICE through the relay, TURN as fallback); a map of peer connections per call; grid UI;
voice-only up to 6, video up to 4.
