# Handoff — releases #6 and #7, in parallel

Two sessions, one repository, no shared memory between them. This file is what
makes that safe.

**Read this first, then your own plan** —
[`release-6-media.md`](release-6-media.md) or
[`release-7-signals.md`](release-7-signals.md).

---

## 1. The seam is already merged. Do not rebuild it.

Releases #6 and #7 both change what a message *is* and how it renders, so they
would have collided in seven places. A seam ticket settled all seven **before
either release starts**, and it is on `main`.

| Settled | Where |
|---|---|
| `MessageDto` — `media?` and `reactions?` | `services/chat/contract/api/message.ts` |
| `MediaDto`, `ReactionSummaryDto` | same file |
| Socket frames — `reaction`, `read`, `presence`, `typing` | `services/chat/contract/api/socket.ts` |
| Every route both releases add | `services/chat/internal/adapters/inbound/http/routes.ts` |
| `ChatDeps` — `media?`, `reactions?`, `readState?` | `.../http/types.ts` |
| Ports — `MediaUrlSigner`, `ReactionRepository`, `ReadStateRepository` | `services/chat/internal/application/ports.ts` |
| `@media/*` path aliases | `tsconfig.base.json` |

> **Neither session edits any file in that table.** If you believe you need to,
> stop and say so — the seam was wrong, and two sessions silently fixing it two
> different ways is the worst available outcome.

## 2. Your file scope

**Release #6 — media**

```
services/media/**                                              new service
services/chat/internal/adapters/inbound/http/handlers/media.ts  yours alone
services/chat/internal/adapters/outbound/media/**               new
clients/web/src/modules/chat/**                                 ⚠️ shared — see §3
terraform/modules/media/**  ·  terraform/live/dev/media.tf      new files only
```

**Release #7 — signals**

```
services/chat/internal/adapters/inbound/http/handlers/reactions.ts    yours alone
services/chat/internal/adapters/inbound/http/handlers/read-state.ts   yours alone
services/chat/internal/adapters/outbound/store/reaction-*.ts          new
services/chat/internal/application/{set,remove}-reaction.ts  etc.     new files
clients/web/src/modules/chat/**                                       ⚠️ shared — see §3
```

The routes you need are **already declared** and answer `501` today, naming your
release. Fill in your handler file; do not add a route.

## 3. The one genuine overlap: `clients/web/src/modules/chat/`

Both releases change how a message renders — #6 adds attachments and thumbnails,
#7 adds reactions and read ticks. There is no way to split that by file in
advance without inventing components neither release needs yet.

**Coordinate on this, once, before either of you writes frontend code.** Three
workable answers, in order of preference:

1. **One session owns the frontend for both releases.** Cleanest. The other
   session does backend and infrastructure only, and the frontend lands as a
   follow-up.
2. **Split by component**, agreed up front: #6 owns `MessageBubble` and anything
   about attachments, #7 owns a new `MessageFooter` for reactions and ticks.
   Works, and requires both sessions to honour a boundary that nothing enforces.
3. **Accept the conflict.** Both edit, and whoever merges second resolves. The
   conflicts are small and obvious; the risk is that resolving them silently
   drops one side's change.

Do **not** leave this undecided and find out at merge.

## 4. Rules both sessions follow

- **`make ci` and `make lint-arch-verify`** before every push. All six
  architecture rules must print *fires*. Green `ci` alone means nothing — the
  rules have silently stopped enforcing twice.
- **`make db-branch NAME=<yours>`** for a private database. `make ci-full`
  resets the shared one from zero, underneath the other session.
- **Do not push to `main` while the other session has work in flight.** This has
  been broken three times here by the person who wrote the rule down (F-4, F-11,
  F-12). Merge at agreed points, not whenever something is ready.
- **`tsconfig.base.json` is done.** #6's aliases are already there, #7 needs
  none. If you find yourself opening it, re-read §1.
- **Prove it against the deployed stack before tagging.** `v5.0.0` was tagged
  before its verification ticket ran, and a whole feature had silently
  disappeared (F-15). Tag last, not first.

## 5. State of the system right now

| | |
|---|---|
| Live | `https://d1b74qyjybwwtc.cloudfront.net` — `an@example.com` / `correct-horse-8` |
| Tags | `v1.0.0` … `v5.0.0` |
| Tests | 329 unit, 69 integration |
| Rules | 6, all enforcing |

**Broken, and not yours to fix unless it blocks you:**

- **Realtime is dead** until ticket **#33** merges — release #5 moved fan-out off
  the send path and no ticket gave it a new home. #33 adds the fourth consumer.
  **Check whether it landed before you test anything involving sockets.**
- **`moderation` retries four times per message** — it calls a retraction
  endpoint that does not exist, because FR-5.6 was never implemented. Ticket
  **#32**.
- **No service-to-service auth exists.** Neither release needs it. Anything that
  has one service call another does.
- **GitHub Actions is dormant** (billing). Your machine is the only gate.
- **Two JWT secrets need rotating** — they were pasted into a transcript. Prod is
  unused so rotating it is free.

## 6. Where the knowledge is

| | |
|---|---|
| How to do a thing | `.claude/skills/` — eleven, and they load themselves |
| The 19 hard rules | `AGENTS.md` |
| Why a decision was made | `docs/decisions.md` — D-01…D-113 |
| What has already gone wrong | `docs/ops/servant-findings.md` — fifteen findings |
| Who owns which table | `docs/reference/data-model.md` |
| What this app still lacks | `docs/reference/feature-gaps.md` |

Read `docs/ops/servant-findings.md` before splitting your own tickets. Most of it
is about the space *between* tickets, which is where both of these releases are
most likely to go wrong.
