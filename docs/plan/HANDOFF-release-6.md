# Handoff — release #6: media

**You are one of two sessions running at once.** The other is
[release #7](HANDOFF-release-7.md), signals. You will not meet it: the seam
below was built and merged specifically so that neither of you opens a file the
other owns. Read this file, then [`release-6-media.md`](release-6-media.md) for
the substance of what you are building.

Everything here was true at **26 Sep 2026**, after PRs #29 and #30 merged.

---

## 1. Your scope

```
services/media/**                                               new service, yours
services/chat/internal/adapters/inbound/http/handlers/media.ts  yours alone
services/chat/internal/adapters/outbound/media/**               new, yours
clients/web/src/modules/chat/components/MessageAttachment.tsx   yours alone
clients/web/src/modules/chat/components/Composer.tsx            yours (attach button)
terraform/modules/media/**  ·  terraform/live/dev/media.tf      new files only
supabase/migrations/<new>.sql                                   new file only
```

## 2. What is already done, and what you therefore must not touch

A seam ticket landed the seven places releases #6 and #7 would have collided in.
It is on `main`. **Do not edit any of these:**

| Already settled | File |
|---|---|
| `MediaDto`, and `media?` on `MessageDto` | `services/chat/contract/api/message.ts` |
| `media?` on `SendMessageRequest` | same file |
| `SocketFrame` union (four new frame kinds) | `services/chat/contract/api/socket.ts` |
| Your two routes, declared and answering 501 | `services/chat/internal/adapters/inbound/http/routes.ts` |
| `MediaUrlSigner` port | `services/chat/internal/application/ports.ts` |
| `ChatDeps.media?` | `services/chat/internal/adapters/inbound/http/types.ts` |
| `@media/*` path aliases | `tsconfig.base.json` |
| The bubble's two extension points | `clients/web/src/modules/chat/components/MessageBubble.tsx` |

> If you believe you need to change one of these, **stop and say so**. The seam
> was wrong, and two parallel sessions silently fixing it two different ways is
> the worst available outcome. This is not a style rule — it is the specific
> failure this handoff exists to prevent (findings F-11 and F-12, both caused by
> predicting a conflict and shipping anyway).

**`tsconfig.base.json` is done.** Your aliases are already there. That file is
exactly what F-12 was about; you never need to open it.

### One thing changed after this list was written

Ticket **#32** added a retraction route (`PATCH
/conversations/:id/messages/:messageId`, FR-5.6 + FR-7.2) and two optional
fields to `MessageDto` — `retractedAt` and `retractedReason`. So
`routes.ts`, `message.ts`, `ports.ts` and `types.ts` each have one more thing
in them than they did when the seam landed.

**This changes nothing for you.** It was done deliberately *before* either
session started, for exactly the reason this whole handoff exists, and those
files are still frozen. It is written down here only so that finding a route
you were not expecting does not read as someone having broken the rule.

Worth knowing for release #7 in particular: a retracted message comes back with
`body: ''` and `retractedAt` set. The body is dropped at the DTO boundary
rather than left to the client to hide, so a footer rendering reactions under a
retracted message is rendering under an empty bubble, not under withdrawn text.

### The routes already exist and answer 501

```
POST /media/uploads        → 501, "release #6, ticket T1"
GET  /media/{id}/url       → 501, "release #6, ticket T1"
```

They are declared in `routes.ts` and implemented in `handlers/media.ts`, which is
yours. A client can be written against a route that exists before it works. Fill
in the handler; **do not add a route**.

### The bubble is already wired for you

`MessageBubble.tsx` mounts `<MessageAttachment message isMine />` above the
message text. That component exists, renders `null`, and is **yours outright**.
Release #7 has its own — `MessageFooter` — below the text. Neither of you opens
the bubble.

`message.media` already flows through `SentMessage`, because
`SentMessage = MessageDto & { status: 'sent' }`. Nothing in `model/types.ts`
needs changing.

---

## 3. What release #6 is

Images, video and documents (FR-5.1…FR-5.9, NFR-8). Three things make it
different from every release so far:

1. **The first byte that does not go through a Lambda.** Upload goes browser →
   S3 directly, via a presigned POST. A 50 MB video through an API Gateway
   payload limit of 10 MB does not work, and neither does paying Lambda to be a
   pipe.
2. **The first asymmetric secret.** CloudFront signed URLs need a private key in
   SSM. `scripts/put-secrets.sh` is where it goes — never git, never `.tfvars`,
   never a GitHub secret (AGENTS rule 4).
3. **The first content the system serves that it did not generate.** A private
   bucket, never public (NFR-8), and every viewing URL signed and short-lived.

### Two things that will bite

**Signed URLs and range requests.** The classic failure is a video that plays
for five minutes and then 403s, because the URL expired mid-stream and the
browser's next range request carried the dead signature. This is the whole
reason viewing goes through CloudFront rather than an S3 presigned GET. **Test
with a real long video and seek to minute 18 of a 20-minute file** — that is
NFR-8's acceptance criterion, and it is why D-50 exists. A 10-second clip proves
nothing.

**`media_meta` is `jsonb`.** `postgres.js` will not encode a bare object into a
jsonb column — pass `JSON.stringify(...)`. `sql.json()` does not help. This has
already cost an afternoon once; it is in the troubleshooting skill.

**No transcoding, and no ffmpeg.** D-51 rules it out explicitly. The video
poster frame is drawn client-side with `<canvas>` before upload (FR-5.8, D-52).
If you find yourself reaching for a media pipeline, re-read those two decisions
first.

---

## 4. Rules

- **`make ci` and `make lint-arch-verify` before every push.** All six
  architecture rules must print *fires*. A green `make ci` on its own means
  nothing — the rules have silently stopped enforcing twice in this repo's life.
- **`make ci-full` before merging** — it rebuilds the database from zero, which
  is the only check that catches a migration ordering mistake (D-64). It resets
  the *shared* database, so run it when the other session is not mid-test.
- **`make db-branch NAME=media`** gives you a private database to work in.
- **Never create a NAT gateway, ALB, VPC or VPC endpoint** (AGENTS rule 1). If
  something seems to need one, it is the wrong shape for this system.
- **Terraform plans; a human applies.** The CI identity cannot apply (D-70).
- **Prefix every AWS resource `ott-`.**
- **Do not push to `main`.** Open a PR. The other session is merging too.

## 5. State of the system

| | |
|---|---|
| Live | `https://d1b74qyjybwwtc.cloudfront.net` — `an@example.com` / `correct-horse-8` |
| Tags | `v1.0.0` … `v5.0.0` |
| Tests | 345 unit, 81 integration |
| Rules | 6, all enforcing |
| Lambdas | `identity`, `chat`, `chat-ws`, and 4 event consumers |
| AWS | account `810412312423`, `ap-southeast-1`, `AWS_PROFILE=workflow-agent-810` |

**Working, verified 26 Sep:** realtime end to end —
`./scripts/smoke-realtime.sh` sends over HTTP and asserts the frame reaches
another user's socket. Run it after any deploy that touches chat.

**Broken, and not yours to fix unless it blocks you:**

- **CI deploys two of six Lambda functions.** `deploy-dev.yml`'s matrix knows
  only `identity` and `chat`; `chat-ws` and all four consumers ship by hand with
  `./scripts/deploy-service.sh <service> dev <entrypoint>`. **This will bite you
  when you add `media`** — adding a service to the matrix is ticket **#34**, not
  yours, but know that merging does not deploy your service.
- **GitHub Actions is dormant** (billing). Your machine is the only gate.
- **`moderation` retries four times per message** — it calls a retraction
  endpoint that does not exist (FR-5.6 unimplemented). Ticket **#32**.
- **No service-to-service auth exists.** If your design has chat calling media
  over HTTP, you have found the gap the hard way — prefer a shared port and a
  direct adapter, as chat already does for everything else.
- **Two JWT secrets need rotating** (pasted into a transcript once).

## 6. Where the knowledge is

| | |
|---|---|
| How to do a thing | `.claude/skills/` — thirteen, and they load themselves |
| The hard rules | `AGENTS.md` |
| Why a decision was made | `docs/decisions.md` — D-01…D-113 |
| What has already gone wrong | `docs/ops/servant-findings.md` — fifteen findings |
| Who owns which table | `docs/reference/data-model.md` |
| What this app still lacks | `docs/reference/feature-gaps.md` |

Relevant skills: `add-service`, `change-database`, `infrastructure`, `frontend`,
`testing-backend`, `deploying`.

## 7. Done when

- All three media kinds upload and render through the **deployed** stack, not
  just locally.
- A 20-minute video seeks to minute 18 and keeps playing.
- The bucket is private; no object is reachable without a signature.
- `make ci-full` green, all six rules fire.
- **The deploy is proven before the tag, not after.** Release #5 was tagged
  while a whole feature was silently missing (F-15). Tag last.

