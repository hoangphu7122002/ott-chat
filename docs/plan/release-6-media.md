# Plan — Release #6: media

Roadmap week 8. Images, video and documents in a conversation (FR-5.2, FR-5.3,
FR-5.4, FR-5.8, FR-5.9, NFR-8).

**Written as a handoff.** Whoever picks this up has not been in the earlier
sessions, so §0 says where the system actually is — including what is broken.

---

## 0. Where things stand before you start

### Live and working

`https://d1b74qyjybwwtc.cloudfront.net` — sign in with `an@example.com` /
`correct-horse-8`.

| | |
|---|---|
| `v1.0.0` | CloudFront + API Gateway + Lambda, a public URL |
| `v2.0.0` | identity: profile, search, contacts |
| `v3.0.0` | chat over HTTP: conversations, groups, membership, history |
| `v4.0.0` | realtime over WebSocket |
| `v5.0.0` | event bus: SNS → 3 SQS → notification, analytics, moderation |

329 unit + 69 integration tests. Six architecture rules, all enforcing.

### Broken or unfinished — read this before trusting the tags

| | |
|---|---|
| **Realtime is currently dead** | Release #5 moved fan-out off the send path (correctly — it broke FR-4.4) and no ticket gave it a new home. `announceMessage` exists, compiles, is tested, and **nothing calls it**. Ticket **#33** adds the fourth consumer that fixes it. **Check whether it merged before you start.** Written up as F-15 |
| **`moderation` retries and fails** | It calls a retraction endpoint that does not exist: FR-5.6 was never implemented — only the `retracted_*` columns exist. Ticket **#32**. Every message costs four invocations instead of one until then |
| **No service-to-service auth exists** | Discovered by #32's research. Nothing in this system authenticates one service to another. Release #6 does not need it; anything that has one service call another does |
| **GitHub Actions is dormant** | Billing. The workflows are correct and have never run. **`make ci-full` on your machine is the only gate** |
| **`v5.0.0` was tagged before its "prove it" ticket ran** | Both plans specify a T6 that verifies the release end to end; both times the tag went first. That is how the realtime break survived. **Do not tag #6 until it is proven against the deployed stack** |

### Two secrets need rotating

The dev and prod Supabase JWT secrets were pasted into a chat transcript. Prod is
unused, so rotating it costs nothing. Dev needs
`./scripts/put-secrets.sh dev` and a redeploy afterwards.

### How to work here

Read the skills in `.claude/skills/` — they load themselves, and
`getting-started` is the first four commands. `AGENTS.md` carries the 19 hard
rules. `docs/ops/servant-findings.md` is fifteen things that went wrong and why;
several will save you an afternoon.

```bash
nvm use && make install && make dev-up && make env-local && make ci-full
make dev          # API :3000, web :5173, Studio :54323
```

---

## 1. What release #6 is

A message can carry a file. The file **never passes through a Lambda**.

```
Browser ──1. ask for an upload URL──► λ media ──► presigned POST (5 min, NFR-8)
   │
   └──2. PUT straight to S3 ───────────────────► ┌──────────┐
                                                  │ S3 media │
   ──3. POST /messages with the key──► λ chat     └──────────┘
                                          │ HeadObject (FR-5.9, D-53)
                                          ▼
Browser ◄──4. CloudFront signed URL (1–2h)──── λ media
```

**Why media never touches Lambda**: a 25 MB video through a function is minutes
of billed time and a timeout waiting to happen, to move bytes the browser could
have sent to S3 itself. Presigned POST puts the transfer where it belongs.

### The requirements, and what each one actually demands

| | | What it means here |
|---|---|---|
| FR-5.2 | `image` ≤ 10 MB | A thumbnail in the chat pane |
| FR-5.3 | `video` ≤ 25 MB, **`.mp4` H.264 only** | **No transcoding** (D-51) and no multipart upload — a single 100 MB PUT dies on campus wifi. State the limit in the report as a conscious choice |
| FR-5.4 | `document` ≤ 25 MB | Downloadable under its **original filename** |
| FR-5.8 | Video poster frame | **Client-side, `<canvas>`, before upload** (D-52). No server-side media processing exists or is wanted |
| FR-5.9 | Server-side validation | The server calls **`HeadObject`** and checks the key prefix belongs to the caller before storing it (D-53) — otherwise a client can reference a key that does not exist, or someone else's |
| NFR-8 | Upload 5 min · view 1–2 h | **Viewing goes through CloudFront, signed** (D-50): a browser plays video with range requests across the whole session, and a 5-minute URL 403s at minute six. CloudFront egress is also free to 1 TB against ~$0.09/GB from S3 |

**The schema is already there.** `chat.messages` has `media_key` and
`media_meta jsonb`, and `message_kind` is a domain-owned list since D-105 — so
`image`/`video`/`document` need a domain change and a deploy, not a migration.

---

## 2. Suggested tickets

Same shape as #3–#5: a seam alone, then parallel, then prove it.

```
T0  seam — the media contract        ← alone, MERGED first
     ├── T1  media service: presign + sign
     ├── T2  chat: accept a media message (HeadObject)
     ├── T3  web: upload, thumbnail, render
     └── T4  infra: S3 bucket, CloudFront behaviour, key policy
              ▼
         T5  prove it, then tag
```

### T0 — the seam
`services/media/contract/api/**` and its ports. Two request/response pairs
(*give me an upload URL*, *give me a viewing URL*), and the shape of
`media_meta`. **Decide the key layout here**: `uploads/<userId>/<uuid>` is what
D-53's prefix check assumes.

### T1 — the media service
Presigned POST with `content-length-range`, an allowed `Content-Type`, and the
caller's own key prefix. A second route returning a CloudFront signed URL.

The signing key is a **private key in SSM** — the first asymmetric secret this
system has. `scripts/put-secrets.sh` is where it goes.

### T2 — chat accepts a media message
`HeadObject` before storing (FR-5.9), size and type enforced **server-side as
well as** in the presign. A `media` message is still a message: same `seq`, same
`clientMsgId` idempotency, same fan-out.

### T3 — the web client
Upload direct to S3 with progress, `<canvas>` poster frame for video before
upload, thumbnails in the pane, and download preserving the original filename.

Read `.claude/skills/frontend`. Media messages go through the **same
`merge()`** — a media message is not a second kind of thing.

### T4 — infrastructure
A private S3 bucket (never public — NFR-8), a CloudFront behaviour for
`/media/*` with a trusted key group, and one IAM role for the media function
scoped to that bucket's prefix only.

**Plan only; a human applies.** Read `.claude/skills/infrastructure` §"Adding a
kind of resource this project has never used" — CloudFront signed URLs and a key
group are both new here.

### T5 — prove it
Upload each of the three kinds through the deployed stack. Seek a video **at
minute 18 of a 20-minute file** — that is NFR-8's acceptance criterion and the
reason D-50 exists. Then, and only then, tag.

---

## 3. Two things that will bite

**Signed URLs and range requests.** The 403-at-minute-six failure is the whole
reason viewing goes through CloudFront rather than S3 presigned GETs. Test it
with a real long video, not a 10-second clip.

**`media_meta` is `jsonb`.** `postgres.js` will not encode a bare object into a
jsonb column — pass `JSON.stringify(...)`. `sql.json()` does not help. This has
already cost an afternoon once; it is in the troubleshooting skill.

---

## 4. What actually happened — closed 27 Sep 2026, `v6.0.0`

Shipped as planned in shape: a seam ticket, four tickets in parallel, then
prove-it. The substance landed on the first try almost everywhere — the presign
carries its three conditions, `verify` overrides what the client claims, viewing
is CloudFront-signed, the poster frame is `<canvas>` in the browser, and no byte
of media ever passed through a Lambda.

**Then eleven defects, all of the same shape**, written up as
[F-16](../ops/servant-findings.md): a value correct at both ends with nothing to
carry it between them. `make ci-full` was green for every one of them.

### The ones worth remembering

| | |
|---|---|
| The bucket had **no CORS rule** | The upload is the only request that goes from the page straight to storage, so it is cross-origin. The browser blocked it before sending: presign issued, nothing after, no error anywhere. Fifteen assertions in `scripts/smoke-media.sh` passed against a feature no browser could use — `curl` is not subject to CORS |
| The CloudFront behaviour was `/media/*` | Every key is `uploads/<userId>/<uuid>`, and CloudFront cannot strip a prefix before asking the origin. A signed URL missed the behaviour, fell through to the **web** bucket, and came back `AccessDenied` — indistinguishable from a rejected signature without reading the XML |
| Three of four Lambda env var names disagreed with the code | And a missing one means "this deployment has no media", a legitimate state — so the routes answered 404 and **nothing failed** |
| `toMessageDto` never mapped the attachment | One file, in no ticket's scope, and therefore no attachment could render anywhere |
| The key has slashes; the route had a segment | `encodeURIComponent` does not survive API Gateway, which decodes `%2F` before routing |

### What the release is worth as evidence

This is the release to cite in the report for **the limits of layered testing**.
Every layer had tests. Every layer's tests passed. Eleven defects lived in the
spaces between them, and each was found by exactly one thing: applying the
infrastructure and calling it, opening a real browser, or signing in as a second
user. That is a concrete, measured argument about coupling and about where a
test's evidence actually ends — worth more than any of the code below it.

### Proven before the tag, not after

All eight checks in the plan ran against the deployed stack, including the one
that matters: a **20-minute** H.264 video, seeked to **minute 18** in Chromium,
which then kept playing. The signature lives 1.98h — 5.9× the video's own length
— an expired one is 403 and a live one mid-file is 206. `v5.0.0` was tagged
while a whole feature was silently missing ([F-15](../ops/servant-findings.md));
this time the tag went last.

### Left open

- **[#56]** a member added to a group never sees the first message after they
  join — `add-member` writes `head + 1` while `historyBefore` filters strictly
  greater. Pre-existing from release #3, and a test asserts the current
  behaviour deliberately, so it needs a decision rather than a one-word fix.
- SPA deep links are broken: navigating directly to `/c/<id>` returns S3
  `AccessDenied`, because CloudFront has no custom error response mapping
  403/404 to `/index.html`. In-app navigation works, which is why it went
  unnoticed.
