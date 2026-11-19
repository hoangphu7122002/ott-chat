# Group calls — research and plan (parked)

*2026-11-18. Status: **parked, not scheduled.** 1-1 calls shipped (D-153, FR-14). Group calls were researched and set
aside: the account's Lambda concurrency limit is 10 (increase requested, AWS case 179499646900801), a 5-way mesh
sends ~600 signalling frames in ~2 s, and the demo is near. Nothing here is built.*

Sources are mostly search snippets and third-party pages; items marked **unverified** need the vendor docs before use.

## 1. Recommendation

1. **Audio-only mesh up to 8**, video mesh up to about 4. It reuses the chat WebSocket and Cloudflare TURN: $0, no vendor.
2. If group video above 4 is required: **Cloudflare Realtime SFU** (1,000 GB/month free, shared with TURN, DIY client) or
   **LiveKit Cloud Build** (free, ~5,000 participant-minutes/month — sources conflict). Put it behind a `CallTransport` port.
3. **Avoid** mediasoup, Janus, Jitsi and self-hosted LiveKit: they need an always-on VM with UDP ports (~$5–9/month) and
   Lambda cannot host them.

## 2. Media options

| Option | Free / price | Server needed | Notes |
|---|---|---|---|
| Mesh | $0 | none | upload = (N−1) streams; 720p@1.5 Mbps is ~4.5 Mbps up at 4 people, ~9 Mbps at 7; audio ~50 kbps/stream |
| LiveKit Cloud Build | $0, ~5,000 min/month (conflicting), 100 concurrent | none | Lambda signs the JWT; best React SDK |
| Cloudflare Realtime SFU | 1,000 GB/month free, then $0.05/GB | none | Lambda proxies HTTPS API calls; no React SDK found |
| Daily / 100ms / Agora | ~10K min/month free (aggregators) | none | token minted by Lambda; Agora suspends on overage |
| mediasoup / Janus / Jitsi / self-host LiveKit | $0 software | **yes** (VM + UDP) | breaks $0 and the serverless stance |

Mesh numbers at 6–8 people are estimates, not benchmarks. An 8-person 30-minute call is 240 participant-minutes
(~20 calls/month on LiveKit's cap).

## 3. What changes in the shipped 1-1 code

The 1-1 design assumes a pair. For groups:

- **Peer from the direct key** (`relay-call-signal.ts`): groups have none. Frames need an explicit `toUserId`, checked
  against the live roster.
- **Route cache** holds one peer per `conversationId|senderId`; block check is a single pair; the glare rule (lowest user
  id wins) does not work. Replace glare with a conditional put: one active call per conversation, the loser joins.
- **Call log** is written once by the caller's client and only for direct conversations. A group needs the **server** to
  write `call_started` / `call_ended` (system messages through `commitGroupChange`, no migration).
- **Limits**: `callFrame` 150/10 s per connection and API Gateway `$default` 1000 rps / burst 2000 (raised from 50 / 100) are too low for mesh.
- **Machine and controller** hold one `peerUserId`, one `RTCPeerConnection`, one remote stream: a participants map and a
  peer map are needed. `CALLS_ENABLED` covers everything: add `GROUP_CALLS_ENABLED`.
- **State**: live roster in a DynamoDB table `ott-calls-<env>` (TTL, heartbeat, conditional put). Neon is not touched per
  signal (D-145). A crashed tab is handled by the heartbeat TTL plus a sweeper or end-on-read.

### Estimate (one engineer, includes tests; real-network risk extra)

| Piece | Days |
|---|---|
| Shared groundwork (contract, domain, DynamoDB repo, join/leave use cases) | 4.5 |
| Mesh: relay, call machine, controller, UI, limits and e2e | +11 (≈ 15.5) |
| SFU instead of mesh: token adapter, SDK wrapper, smaller machine, UI, vendor setup | +9 (≈ 13.5) |

An audio-only first cut would be smaller (no video grid); not estimated.

New env/Terraform: DynamoDB table + IAM for both chat functions, route keys, `GROUP_CALLS_ENABLED`,
`CALLS_MAX_PARTICIPANTS` (server-enforced), `CALLS_TABLE`; an SFU adds SSM parameters and `CALL_SFU_PROVIDER`. Docs to
update: requirements FR-14 and §1.3, a new decision (D-154), `docs/ops/calls.md`, GLOSSARY "Call".

## 4. UX patterns (mostly unverified)

- WhatsApp has "joinable calls" (2021): ring everyone by default, and someone who missed it can join in progress.
- Telegram voice chats are open rooms inside a group; members join without ringing; video is a separate mode.
- Discord voice channels are always open; DM calls ring.
- Caps in the sources conflict (WhatsApp 8 → 32, Telegram video 30, Zalo 4 or 7 in blogs): treat as unverified.
- Telegram desktop pins a shared screen automatically. No source confirmed active-speaker highlighting.

**Minimum for a credible demo:** one-tap start; a visible "call in progress" entry with a Join button for late joiners; a
small enforced cap (e.g. 8); mute, camera, leave; a simple grid; started / ended / missed lines in the chat; only chat
members can join. Nice to have: active speaker, screen share, participant list, pinned tile.

## 5. Decisions still needed before building

1. **Participant cap**: 4, 5, or audio-only 8.
2. **Block policy in a group**: refuse to join if any pair has blocked, or skip that pair's mesh edge (an SFU cannot).
3. **Ringing**: ring online members (capped), or banner + Join only (no ring).

Leaning: banner + Join, audio-only first, cap 8.

## 6. Preconditions

- Lambda concurrent executions raised above 10 (request open), then re-run the burst check that proves the rate limit
  answers 429 + `Retry-After`.
- Optional: a Cloudflare account for TURN (needed for calls over mobile data, 1-1 included).
