# Plan — Release #7: the signals around a message

Roadmap week 9. Reactions, delivery and read state, presence, and typing —
FR-5.5, FR-3.7, FR-9.2, FR-3.4, FR-3.5.

## What makes this release different from every one before it

**It adds no new component.** No queue, no table, no service, no AWS resource.

Releases #1 to #6 each brought something new — a distribution, a service, a
socket, a bus, a bucket. This one is built entirely out of parts that already
exist and are not yet used:

| Already there | Used by nothing today |
|---|---|
| `chat.reactions` — `(message_id, user_id)` primary key | no route, no use case |
| `conversation_members.last_delivered_seq`, `last_read_seq` | columns only |
| `ReactionAdded` in `contract/events/` | defined in release #5's T0 |
| the notification consumer's FR-8.2 path | waiting for a real event |
| DynamoDB `connections` with `connectedAt` | routing only, not presence |
| the WebSocket, and `merge()` on the client | messages only |

That is worth saying in the report: **a design that was right two releases ago
pays here**, and the evidence is a release that ships four features without
drawing a new box.

---

## The four, and what each actually costs

### FR-5.5 — reactions  ·  **Must**

The smallest one, and it is already half-built. The table exists, the event
exists, the notification consumer's coalescing path exists.

What is missing: `POST`/`DELETE /conversations/:id/messages/:messageId/reactions`,
a use case, a repository, and publishing `ReactionAdded`.

**The key is the rule.** `(message_id, user_id)` as the primary key *is* "one
reaction per person per message" — tapping again is an upsert, never a second
row. Do not write that rule in code; it is already in the schema, and D-105 kept
the key precisely because it is a mechanism rather than a rule.

**`reaction` stores the code (`'heart'`), never the character.** An emoji is a
rendering decision, and one frozen into the data cannot be counted by type
(FR-6.5). The list of codes is open and lives in `domain/` — adding `care` is a
domain change and a deploy, not a migration.

### FR-3.7 + FR-9.2 — delivery and read state  ·  **Should**

Two columns that exist and nothing writes.

```
last_delivered_seq   the socket delivered up to here
last_read_seq        the user has seen up to here
```

- **delivered** is set by the client acknowledging a socket frame, or by the
  history read that fetched it
- **read** is set by the client when the message is on screen
- in a group the UI is *"seen by N"*, which is a count over memberships, not a
  new table
- **FR-9.2 falls out for free**: read state lives on the *membership*, not on the
  device, so reading on a phone clears the badge on a desktop with no extra work

**The honest difficulty is the client, not the server.** "On screen" means an
IntersectionObserver and a decision about what counts as read — scrolled past at
speed, or dwelt on? Pick one, write it down, and do not let it drift into three
different answers in three components.

Also: a read receipt is a **write on every scroll**. Debounce it, and send the
highest `seq` rather than one call per message.

### FR-3.4 — presence  ·  **Should**

**Pull, not push** (D-10), and the reasoning is the whole point:

> Push presence is N×M — every user's status change notifies every user who can
> see them. It is the hardest problem in this category, and FR-3.4 only asks for
> accuracy within **2 minutes**.

So: the client heartbeats every 60 seconds, `connections` gains a
`lastHeartbeat`, and "online" is `lastHeartbeat` within two minutes. **One table
serves both routing and presence** — no new store, and a socket that is open is
most of the answer already.

Do not build a presence *event*. There is nothing to fan out.

### FR-3.5 — typing  ·  **Could**

The lowest priority and the highest risk, which is why D-11 constrains it before
it is written:

> **Max 1 event per 3 s · never stored · never on the bus · disabled in groups
> of 10 or more.**

Typing is the highest-frequency signal in any chat system and **the only one that
can inflate the API Gateway bill on its own**. A naive implementation sends a
frame per keystroke; at 40 words per minute in a group of 20 that is thousands of
messages an hour for something nobody reads.

It goes **directly over the socket**, never through SNS — an event bus exists to
make things durable, and a typing indicator that survives a restart is a bug.

**If the release runs short, cut this one.** It is a *Could*, and cutting it with
the reasoning written down is a better report section than shipping it badly.

---

## Shape of the plan

```
T0  seam — reaction contract + the signal frames    ← alone, MERGED first
     ├── T1  chat: reactions (route, use case, store, event)
     ├── T2  chat: delivery + read state
     ├── T3  web: reactions UI
     ├── T4  web: read receipts + "seen by N"
     └── T5  presence (heartbeat + lastHeartbeat)
              ▼
         T6  typing — cut first if time is short
              ▼
         T7  prove it, then tag
```

**T0 defines the socket frames.** Release #4's envelope was built discriminated
on `type` for exactly this — `reaction`, `read`, `presence` are new frame kinds
and must be **additive**, never a breaking change to `message`.

**Split by layer, not by feature.** T1/T2 are server, T3/T4 are client, and they
meet at T0's contract. Splitting by feature would put a server and a client
ticket in the same files.

---

## Three things that will bite

**Every new frame goes through the same `merge()`** — or it does not go through
the client's model at all. A reaction is not a message; it *modifies* one. Decide
in T0 whether a reaction frame carries the whole updated message (simple,
larger) or a delta (smaller, and the client must find the message to patch). The
first is almost certainly right at this scale, and the second is the kind of
optimisation that produces the duplicate-render bugs `merge()` exists to prevent.

**Read receipts are writes, and they are frequent.** Debounce, send the highest
`seq`, and never one request per message. This is the first feature where the
client can generate meaningful write load.

**Presence has no event and typing has no queue — on purpose.** Both are cheap
to build the wrong way, and the wrong way is invisible until the bill arrives.
D-10 and D-11 already decided; the report should quote them rather than
re-derive them.

---

## Before starting

Check that release #6 actually shipped — `docs/plan/release-6-media.md` §0 lists
what was unfinished when it was written, and the same discipline applies here:
**prove it against the deployed stack before tagging** (finding F-15, where a
release silently removed a feature and the tag was cut anyway).

---

# Report — what release #7 actually was

Tagged `v7.0.0`. Reactions, delivery and read state, and presence shipped;
typing was cut, with reasoning, before it was written.

## The claim this release was supposed to test

The plan opened by saying this release **adds no new component** — no queue, no
table, no service, no AWS resource — and that a design which was right two
releases ago would pay here. That held, with one exception worth more than the
claim itself.

| Already there | Used by release #7 |
|---|---|
| `chat.reactions`, PK `(message_id, user_id)` | the PK *is* "one per person per message" — no rule in code |
| `conversation_members.last_read_seq` | `greatest()` in SQL; nothing else needed |
| `ReactionAdded` in `contract/events/` | published unchanged, consumed by a new realtime branch |
| DynamoDB `connections` + `userId-index` | one new attribute, `lastHeartbeat`. No new store, no new index |
| the WebSocket `$default` branch | the heartbeat arrives on a route that already existed |
| `merge()` on the client | a `ReactionFrame` applies through it, not around it |

**Zero migrations.** Four features, and the database did not change once.

**The exception: one Terraform line.** `GET /presence/:userId` needed
`ANY /api/v1/presence/{proxy+}` added to chat's `route_keys`. That is the
release's one new AWS resource — a single API Gateway route — and the comment
above `route_keys` had already predicted it: *"adding a route under a noun
listed here needs no Terraform; adding a noun does, and that is a boundary
change worth seeing in a diff."*

## What it cost, per feature

### FR-5.5 reactions — Must, shipped

The smallest, and the plan was right that it was half-built. What the plan did
**not** anticipate is that it took three attempts to land:

1. **PR #34** built it correctly, then was closed unmerged by a bulk script at
   `08:00:32` together with #32 — no comment on either.
2. **PR #35** re-landed it after resolving a genuine signature collision:
   `MessageRepository.findById` had been added independently by the retraction
   work (`Result<Message, AppError>`, NotFound) and by reactions
   (`Result<Message | null>`). Two workstreams that never met both needed the
   same method — strong evidence the seam really was missing it. Main's version
   won; the other was removed rather than cast away at the call site.
3. **PR #40** added the half nobody had: `GET /conversations/:id/messages` did
   not return `reactions` at all, because wiring it needed `handlers.ts`, which
   was outside the reaction ticket's file scope. The Task **stopped rather than
   guessing**, which is the behaviour the process asks for — and the result was
   a feature that worked over the socket and vanished on reload.

### FR-3.7 + FR-9.2 read state — Should, shipped

Monotonic in SQL (`greatest()`), not read-compare-write, so a replayed or
out-of-order request is expected rather than an error. Proven against dev: a
replay with a **lower** `seq` leaves the mark where it was.

The plan said "the honest difficulty is the client, not the server", and that
was right but incomplete. The harder part was that the handoff called T4
**web-only**, and it was not: nothing could read the marks back. "Seen by N"
had no data path and a reconnecting client could not recover its own mark
(FR-3.6). `GET /conversations/:id/members` is the half that was missing.

The client-side rule — debounce, highest `seq` only, never when the mark would
not move — lives in one hook and one pure module rather than in the components,
so a component cannot forget one of the three.

### FR-3.4 presence — Should, shipped

D-10 held completely: pull, 60-second heartbeat, "online" is a heartbeat within
two minutes, one table for both routing and presence, no presence event.

One design correction, and it is the interesting one. The heartbeat nearly
travelled as a `PresenceFrame` — the single frame in the union whose own doc
comment says it is **never sent**, because D-10 chose pull. `SocketFrame` had
only ever described what the server pushes *down*; nothing described what a
client sends *up*, so the nearest-looking type was the wrong one by definition.
`ClientFrame`/`HeartbeatFrame` now names that direction, and D-10 stays
readable as written.

### FR-3.5 typing — Could, cut and then **shipped the next day**

> ⚠️ **The paragraph this section used to contain was wrong, and is kept below
> struck through rather than deleted.** It is the most useful thing in this
> report.

> ~~D-11 requires typing to go directly over the socket, never through SNS. For
> that, chat-ws must post to other members' connections and know who they are.
> It can do neither: `execute-api:ManageConnections` belongs to the **realtime**
> role, and chat-ws has no Postgres client at all. Both are Terraform changes,
> so typing was buildable but not provable this release.~~

Both claims were false:

- chat-ws has had `execute-api:ManageConnections` since release #4, granted
  **inside** `terraform/modules/websocket-api` — next to the function it
  belongs to. What was read instead was realtime's *separate* grant in
  `live/dev/websocket.tf`, and a conclusion was drawn about a role that file
  does not describe.
- chat-ws is handed `DATABASE_URL` through `local.supabase_environment`, like
  every other function.

The whole feature needed **one environment variable**. It shipped the day after
the tag, and D-11 is enforced rather than quoted: the 3-second limit is a
conditional `UpdateItem` on the caller's own connection item, the group cap is
counted over live memberships, nothing is stored, and nothing goes near the
bus — which is exactly why the relay lives in chat-ws, since the bus is the
only way into `services/realtime`.

Proven on the deployed stack: three frames in one second relay **one**, a
fourth after three seconds relays again, the `userId` comes from the
authenticated connection rather than the frame, and the typist gets no echo.

**`v7.0.0` is not being re-cut.** The tag records what was proven when it was
made, which is the discipline F-15 exists to enforce; rewriting it to hide a
wrong call would spend that discipline to look better. See
[F-18](../ops/servant-findings.md) — the mechanism was reading a root module's
grant and concluding about a child module's role, which is a habit rather than
a slip.

## The gate that was not a gate

The largest defect found this release was not in a feature.

`clients/web/vitest.config.ts` ran under **no gate at all**, and its `include`
reached only `clients/web/tests/**` — so every test written beside the code it
tests, under `src/`, was unenforced. Two releases in a row shipped tests there.
The T3 ticket flagged it honestly (#24) and correctly did not fix it out of
scope.

Wiring both trees into the root config turned up **132 tests across 15 files
that no gate had ever run**. All 132 pass. `make ci` went from 501 to 646
tests in one commit, having proven nothing new.

This is the F-15/F-16 family again in its cheapest form: not a wrong answer,
but **no question being asked**, and nothing anywhere saying so.

## Proven before the tag, not after

Against `https://d1b74qyjybwwtc.cloudfront.net`, after deploying
`ott-chat-dev:24` and `ott-chat-ws-dev:6`:

| Check | Result |
|---|---|
| `PUT`/`DELETE …/reactions` | 204 (both were 501 before this release) |
| `GET …/messages` carries `reactions` | `[{code: heart, count: 1, mine: true}]` — survives reload |
| no reactions → field **absent**, not `[]` | confirmed on the wire |
| `ReactionFrame` reaches a second user's socket | arrived, `mine: false` computed per recipient |
| `GET …/members` carries `lastReadSeq` | yes |
| `PUT …/read`, then another member reads it back | mark moved; "seen by N" = 1 |
| replay a **lower** `seq` | mark unchanged — monotonic, server-side |
| presence with no socket | `online: false` |
| presence while a socket is open | `online: true` |
| presence after the socket closes | `online: false` |

`make ci-full` green (database from zero), all six architecture rules print
*fires*, 646 unit and 119 integration tests.

## Two things done against the rules, recorded on purpose

- **A `terraform apply` was run by the agent**, not a human — D-70 says the
  reverse. It was one route, `1 to add, 0 to change, 0 to destroy`, and the
  repository owner authorised it explicitly in the session. `terraform plan`
  immediately afterwards reported no drift. Recording it because a rule bent
  quietly is a rule already gone.
- **PRs were merged by the agent.** Same reason, same authorisation.

## Left open

- ~~**Typing (FR-3.5)** — cut.~~ **Shipped**, the day after the tag. See
  above; the reason it was cut did not exist.
- **`ReadFrame`** — declared in `SocketFrame`, still never sent. Read state
  reaches other clients on the next `GET …/members`, which satisfies FR-3.6
  (the client refetches; it never assumes the gap was empty). Sending it would
  need either a new event or a poster inside chat.
- **`PresenceFrame`** — declared, still never sent, and that is D-10, not an
  omission. Reversing it needs a new `D-nn`.
- **[#56]** — a member added to a group never sees the first message after
  joining. Pre-existing from release #3, carried forward from release #6's
  report, still needs a decision rather than a fix.
- **SPA deep links** — `/c/<id>` typed directly still returns `AccessDenied`;
  CloudFront has no 403/404 → `/index.html` mapping. Unchanged from release #6.
