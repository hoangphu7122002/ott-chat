# Plan — Release #4: realtime

Roadmap week 6. A message sent in one browser appears in another without a
reload (FR-3.1), and a message sent while the recipient was away is still there
when they return (FR-3.6).

**Scope**: FR-3.1 realtime delivery · FR-3.6 durability across a disconnect ·
FR-3.7 delivered/read state · FR-9.1 multi-device (a user may hold several
connections).

**Why a socket at all**: recorded as [D-110](../decisions.md) — it buys latency,
not correctness, and the decision was built to be reversible.

**Out of scope, deliberately**: FR-3.4 presence and FR-3.5 typing — both are
*Should*/*Could*, both are noisy, and both are far easier once a socket exists
than they are while designing one.

## What makes this release different from #3

Everything so far has been request/response. This adds a connection that
outlives a request, and three things follow that the codebase has never had to
answer:

| | |
|---|---|
| **Where does a connection live?** A Lambda cannot hold one. API Gateway does, and gives us a `connectionId` — which has to be stored somewhere, keyed by user, and cleaned up when it goes stale |
| **Who does a message go to?** Membership, read from chat's own tables — never a replicated copy (AGENTS rule 12), because an authorisation check on eventually-consistent data is a bug with a delay on it |
| **What happens to a message nobody was connected for?** Nothing special. It is already in Postgres; the socket is a *delivery optimisation*, not the system of record. FR-3.6 is satisfied by the history endpoint that already exists |

That third point is the one to keep hold of. **The socket must not become a
second way for a message to exist.** `POST /messages` stays the only writer;
the socket only announces what that write already did.

## Shape of the plan

```
T0  seam                          ← alone, MERGED first
     ├── T1  connections store (DynamoDB)
     ├── T2  chat-ws service: connect / disconnect / authorise
     ├── T3  fan-out: a message, to the right sockets
     ├── T4  infra: WebSocket API + DynamoDB table
     └── T5  web: the socket client, and merge() under real pushes
              ▼
         T6  wire it together and prove it with two browsers
```

---

## T0 — the seam

**Runs alone.** Follow the **servant** and **add-service** skills.

| | |
|---|---|
| **File scope** | `services/chat/contract/api/**` · `services/chat/internal/application/ports.ts` · `services/chat/internal/domain/**` · `tsconfig.base.json` |

Deliver:

1. **`ConnectionRepository`** in `ports.ts` — `register(userId, connectionId, now)`,
   `forget(connectionId)`, `listForUsers(userIds)`. Every method returns `Result`.
   No DynamoDB vocabulary: the port says "connection", not "item".
2. **The socket message envelope** in `contract/api/` — what the server pushes,
   and it must be **the same `MessageDto` the HTTP route returns**. Two shapes
   for one message is how a client ends up with two code paths and a bug in the
   one that is exercised less.
3. **`ConnectionId`** in `domain/` if it needs any rule at all. It may not — an
   opaque string from API Gateway is fine, and a value object that validates
   nothing is ceremony.

**Write the two contracts down**, because T1, T2 and T3 will each assume
something:

- **`forget` is idempotent** and succeeds when the connection is already gone. A
  disconnect can arrive twice, or never.
- **`listForUsers` may return a stale connection.** A client that vanished never
  told anyone, so the fan-out must treat a failed post as normal and clean up —
  not as an error worth failing the send for.

## T1 — the connections store

| | |
|---|---|
| **File scope** | `services/chat/internal/adapters/outbound/connections/**` · `services/chat/tests/integration/connections*` |

DynamoDB, against LocalStack (`make dev-up` already runs it). Read the
**testing-backend** skill: the port's documented contract is what the
integration tests must assert, especially the idempotent `forget`.

Same rules as every outbound adapter: take the client as an argument, return
`Result`, never throw, and **no vendor name in a file or an export** — the
folder is `connections/`, the factory is `createConnectionRepository`.

Set a **TTL attribute**. A connection nothing cleans up is a row that outlives
its socket, and the fan-out will try to post to it forever.

## T2 — the `chat-ws` service

| | |
|---|---|
| **File scope** | `services/chat/internal/entrypoints/ws/**` · `services/chat/internal/adapters/inbound/ws/**` |

Three routes, which is all API Gateway WebSocket has: `$connect`, `$disconnect`,
`$default`.

**Authorise on `$connect`, once.** The token arrives as a query parameter,
because a browser `WebSocket` cannot set headers — that is the one place this
system deviates from "the token is in the Authorization header", and it is worth
a comment saying why. Verify it with the same `verifyAccessToken` the HTTP side
uses; a second verifier is a second thing to get wrong.

`$disconnect` calls `forget` and nothing else. It is best-effort: API Gateway
does not promise to deliver it.

`$default` should do **nothing** for now. The client sends over HTTP; the socket
is one-directional in this release. A socket that accepts writes is a second
writer, and that is the thing this plan is most concerned to avoid.

## T3 — fan-out

| | |
|---|---|
| **File scope** | `services/chat/internal/application/announce-message.ts` · its tests |

A use case, in `application/`, with ports — not code hidden in a handler.

```
sendMessage (already exists, unchanged)
  → announceMessage(ports, { conversationId, message })
      → memberships.listMembers(conversationId)     ← chat's own table
      → connections.listForUsers(memberIds)
      → post to each, forgetting the ones that fail
```

Rules that belong here and must each have a test:

- a member who joined later than this message's `seq` still receives it — they
  are a member **now**
- a removed member receives **nothing**, immediately (FR-2.4)
- **a failed post is not an error.** Forget that connection and carry on. The
  message is already committed; failing the send because a socket died would
  make delivery worse, not better
- the sender's own other devices receive it too (FR-9.1)

**`sendMessage` must not fail if announcing fails.** Write that as a test.

## T4 — the infrastructure

| | |
|---|---|
| **File scope** | `terraform/modules/websocket-api/**` · `terraform/live/dev/**` |

The first genuinely new kind of resource this project has added. Follow the
nine steps in the **infrastructure** skill — in particular: check it against
rule 1 first (**no VPC, no NAT**; API Gateway and DynamoDB are both reachable
without one), find out what it costs and write the number down, and name
everything through `config/`.

DynamoDB `ott-connections-dev`: partition key `connectionId`, a GSI on `userId`
for `listForUsers`, and TTL enabled. On-demand billing — this is 25 GB free and
provisioned capacity is a decision nobody wants to revisit weekly.

The WebSocket API needs its own deploy step; it is not the HTTP API with
another route. Give `chat-ws` its own Lambda and its own alias, so it rolls back
independently.

## T5 — the web client

| | |
|---|---|
| **File scope** | `clients/web/src/modules/chat/**` |

Read the **frontend** skill first, and **do not change `model/merge` to
accommodate the socket.** If a socket frame cannot go through `merge` unchanged,
the frame is the wrong shape — that is why T0 makes the socket envelope the same
`MessageDto`.

This is where the limit `merge` documents about itself gets tested for real:

> *"a `sending` message merged in after its `sent` counterpart would sit under a
> different key and render twice"*

Release #4 is exactly the condition it names — the socket can re-announce a send
that is still in flight. **Write that test first and watch it fail**, then
decide: make `merge` handle it, or make the socket path not produce it. Either
is defensible; leaving the comment true and untested is not.

Reconnect with backoff. A socket that drops and never comes back is
indistinguishable, from the user's side, from an app that stopped working.

## T6 — wire it together and prove it

**Needs T1–T5.**

| | |
|---|---|
| **File scope** | `tools/dev-server/**` · `tests/e2e/**` · `terraform/live/dev/**` |

1. The dev server needs to serve a WebSocket, or say clearly that it does not
   and that realtime is only testable against dev. **Say which**, in the SOP —
   "it works in the cloud" is not a development story.
2. An e2e test with **two browser contexts**: A sends, B receives without
   reloading. That is the whole release in one test.
3. Kill the socket mid-test and assert the message still arrives on reconnect
   (FR-3.6). The history endpoint is what makes that true, so this also proves
   the socket did not become the system of record.

## Configuring these as Servant tickets

Each ticket carries the file scope verbatim, the FR ids, which skills to read,
and which gate to run — `make ci` for everyone except the ticket that owns a
schema change. See the **servant** skill, and give each ticket its own database:

```bash
make db-branch NAME=<ticket>
```

## What is deliberately not in this release

| | Why |
|---|---|
| Presence (FR-3.4) | *Should*, pull-based by design (D-10), and much cheaper once connections are already tracked |
| Typing (FR-3.5) | *Could*, rate-limited, disabled in groups of 10+ (D-11). Pure addition later |
| Sending over the socket | The socket stays one-directional. One writer, one ordering, one place to be wrong |
