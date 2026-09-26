# Handoff — release #7: the signals around a message

**You are one of two sessions running at once.** The other is
[release #6](HANDOFF-release-6.md), media. You will not meet it: the seam below
was built and merged specifically so that neither of you opens a file the other
owns. Read this file, then [`release-7-signals.md`](release-7-signals.md) for
the substance of what you are building.

Everything here was true at **26 Sep 2026**, after PRs #29 and #30 merged.

---

## 1. Your scope

```
services/chat/internal/adapters/inbound/http/handlers/reactions.ts    yours alone
services/chat/internal/adapters/inbound/http/handlers/read-state.ts   yours alone
services/chat/internal/adapters/outbound/store/reaction-*.ts          new, yours
services/chat/internal/application/{set,remove}-reaction.ts  etc.     new files
clients/web/src/modules/chat/components/MessageFooter.tsx             yours alone
clients/web/src/modules/chat/hooks/useChatSocket.ts                   yours
clients/web/src/modules/chat/model/**                                 yours
supabase/migrations/<new>.sql                                         new file only
```

## 2. What is already done, and what you therefore must not touch

A seam ticket landed the seven places releases #6 and #7 would have collided in.
It is on `main`. **Do not edit any of these:**

| Already settled | File |
|---|---|
| `ReactionSummaryDto`, and `reactions?` on `MessageDto` | `services/chat/contract/api/message.ts` |
| `SocketFrame` union — `reaction`, `read`, `presence`, `typing` | `services/chat/contract/api/socket.ts` |
| Your three routes, declared and answering 501 | `services/chat/internal/adapters/inbound/http/routes.ts` |
| `ReactionRepository`, `ReadStateRepository` ports | `services/chat/internal/application/ports.ts` |
| `ChatDeps.reactions?` and `.readState?` | `services/chat/internal/adapters/inbound/http/types.ts` |
| The bubble's two extension points | `clients/web/src/modules/chat/components/MessageBubble.tsx` |
| `@media/*` path aliases (not yours, but there) | `tsconfig.base.json` |

> If you believe you need to change one of these, **stop and say so**. The seam
> was wrong, and two parallel sessions silently fixing it two different ways is
> the worst available outcome. This is not a style rule — it is the specific
> failure this handoff exists to prevent (findings F-11 and F-12, both caused by
> predicting a conflict and shipping anyway).

### The frames are already decided — read this before designing anything

`SocketFrame` is a union discriminated on `type`, and the four new kinds are
already declared. **`ReactionFrame` carries the whole reaction summary, not a
delta.** That was decided deliberately and the reasoning is in the file: a client
that missed a frame cannot reconstruct a count from deltas, and there is no
frame-sequence protocol here to tell it that it missed one. A delta is the kind
of optimisation that produces exactly the duplicate-render bugs `merge()` exists
to prevent.

`PresenceFrame` is declared and **may never be sent**. D-10 chose pull over push
for presence. Do not take the frame's existence as a decision to use it.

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
POST   /messages/{id}/reactions   → 501, "release #7"
DELETE /messages/{id}/reactions   → 501, "release #7"
PUT    /conversations/{id}/read   → 501, "release #7"
```

Declared in `routes.ts`, implemented in `handlers/reactions.ts` and
`handlers/read-state.ts`, which are yours. Fill in the handlers; **do not add a
route**.

### The bubble is already wired for you

`MessageBubble.tsx` mounts `<MessageFooter message isMine />` below the message
text. That component exists, renders `null`, and is **yours outright**. Release
#6 has its own — `MessageAttachment` — above the text. Neither of you opens the
bubble.

`message.reactions` already flows through `SentMessage`, because
`SentMessage = MessageDto & { status: 'sent' }`. Read state is deliberately
*not* on the message; see below.

---

## 3. What release #7 is

Reactions (FR-5.5, **Must**), delivery and read state (FR-3.7 + FR-9.2,
*Should*), presence (FR-3.4, *Should*), typing (FR-3.5, *Could*).

**This is the first release that adds no new component.** No new service, no new
queue, no new table family — four features that all live inside chat and the web
client. That makes it the release where the architecture is tested rather than
extended: everything you need already exists, and if something is awkward to
build, that is information about the design, not an excuse to add a component.

**Split by layer, not by feature.** Server tickets and client tickets meet at
the contract. Splitting by feature would put a server and a client ticket in the
same files.

### Three things that will bite

**Every new frame goes through the same `merge()`** — or it does not reach the
client's model at all. A reaction is not a message; it *modifies* one. The
frame carries the whole updated summary (above), so applying it is a
replacement, not a patch.

**Read receipts are writes, and they are frequent.** This is the first feature
where the client generates meaningful write load. Debounce, send the highest
`seq` only, never one request per message. And keep read position as **one row
per member per conversation that moves** — not a field on each message, which
would mean rewriting every message in the pane each time someone scrolls.

**Presence has no event and typing has no queue — on purpose.** Both are cheap
to build the wrong way, and the wrong way is invisible until the bill arrives.
D-10 and D-11 already decided this; quote them rather than re-derive them.

---

## 4. Rules

- **`make ci` and `make lint-arch-verify` before every push.** All six
  architecture rules must print *fires*. A green `make ci` on its own means
  nothing — the rules have silently stopped enforcing twice in this repo's life.
- **`make ci-full` before merging** — it rebuilds the database from zero, which
  is the only check that catches a migration ordering mistake (D-64). It resets
  the *shared* database, so run it when the other session is not mid-test.
- **`make db-branch NAME=signals`** gives you a private database to work in.
- **No CHECK constraints, no foreign keys** — this database relies on
  soft-delete and the code already enforces what a CHECK would repeat. PK and
  UNIQUE stay; a reaction is naturally `UNIQUE (message_id, user_id, emoji)` and
  that one earns its place.
- **Terraform plans; a human applies** (D-70). You probably need no Terraform at
  all, which is itself worth saying in the report.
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

**Working, verified 26 Sep:** realtime end to end.
`./scripts/smoke-realtime.sh` sends over HTTP and asserts the frame reaches
another user's socket — **your release adds three more frame kinds to that same
path, so this script is your nearest existing model for proving them.** Run it
after any deploy that touches chat or realtime.

One number in it is worth knowing before you design anything: the frame arrives
**~2.2 seconds after** the HTTP response, because release #5 moved fan-out off
the send path (FR-4.4). Delivery is eventual. A reaction will feel the same way.
Do not build a UI that assumes a frame confirms an action — show it optimistically
and let the frame reconcile, exactly as `merge()` already does for messages.

**Broken, and not yours to fix unless it blocks you:**

- **CI deploys two of six Lambda functions.** `deploy-dev.yml`'s matrix knows
  only `identity` and `chat`; `chat-ws` and all four consumers ship by hand with
  `./scripts/deploy-service.sh <service> dev <entrypoint>`. **`chat-ws` matters
  to you** — if your frames do not appear after a merge, this is why. Ticket
  **#34**, not yours.
- **GitHub Actions is dormant** (billing). Your machine is the only gate.
- **`moderation` retries four times per message** — it calls a retraction
  endpoint that does not exist (FR-5.6 unimplemented). Ticket **#32**.
- **Two JWT secrets need rotating** (pasted into a transcript once).

## 6. Where the knowledge is

| | |
|---|---|
| How to do a thing | `.claude/skills/` — thirteen, and they load themselves |
| The hard rules | `AGENTS.md` |
| Why a decision was made | `docs/decisions.md` — D-01…D-113, and D-10/D-11 are yours |
| What has already gone wrong | `docs/ops/servant-findings.md` — fifteen findings |
| Who owns which table | `docs/reference/data-model.md` |
| What this app still lacks | `docs/reference/feature-gaps.md` |

Relevant skills: `add-endpoint`, `change-database`, `frontend`,
`testing-backend`, `testing-frontend`, `deploying`.

## 7. Done when

- A reaction added by one user appears on another user's screen without a
  refresh, through the **deployed** stack.
- Read state survives a reconnect — the client refetches rather than assuming
  the gap was empty (FR-3.6).
- Reactions do not re-render the message list twice. `merge.test.ts` is where
  that gets proven.
- `make ci-full` green, all six rules fire.
- **The deploy is proven before the tag, not after.** Release #5 was tagged
  while a whole feature was silently missing (F-15). Tag last.
- Typing (FR-3.5) is a **Could** — cut it first if time is short, and say in the
  report that it was cut rather than leaving it half-built.

