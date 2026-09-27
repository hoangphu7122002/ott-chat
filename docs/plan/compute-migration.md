# Moving off Lambda, later

Written for: whoever has to decide this, and §6 of the report.

Nothing here is scheduled. It exists because the question *"how hard would ECS
be?"* has an answer that changes depending on what is done **today**, and the
answer is worth writing down while the choice is still free.

**Nothing in this document needs doing now.** The current architecture costs
under $0.50/month and every option below costs more.

---

## What does not change, in any option

The microservice structure is **independent of compute**, and that is the whole
point of the shape the code already has.

```
services/<name>/
  contract/          the only thing another service may read
  internal/
    domain/          no AWS, no HTTP, no database
    application/     use cases + ports
    adapters/        inbound/ · outbound/
    entrypoints/     ← the ONLY layer that names a compute platform
```

Six services — `identity`, `chat`, `notification`, `analytics`, `moderation`,
`realtime` — their boundaries, `contract/` as the sole shared surface, "a
service writes only its own schema", dependencies pointing inward — **none of it
depends on Lambda**, and none of it would change.

Release #5 T7 proved that rather than asserted it: `realtime` was added as a
sixth service and a fourth event consumer, and `chat` changed only to *remove*
the fan-out it no longer does. Ten lines of Terraform, one entry in a map.

Two things keep that true rather than hoped for:

- **Rule 6** (`make lint-arch-verify`): `@aws-sdk` may appear only in
`entrypoints/` and `adapters/outbound/`. An import into a use case fails CI.
- `tools/dev-server` already runs identity and chat over Express with no AWS
at all — the same `handleRequest`, the same route tables, the same
repositories. It is the container prototype, and it is exercised every day.
**The day it stops working is the day this document stops being true.**
Worth being precise about what it does *not* cover, because that is where the
migration effort actually is: it mounts **two of the seven functions**. There
is no Express equivalent of `chat-ws`, and none of the four SQS consumers — a
consumer is *called* by Lambda today and would have to poll in a container
(see Option B's table). The prototype proves the HTTP path ports cleanly; it
says nothing about the two shapes that are hard.

---

## Option A — stay on Lambda *(current, and the default)*

```
             CloudFront
                  │
       ┌──────────┴──────────┐
       ▼                     ▼
 API Gateway HTTP      API Gateway WS
       │                     │
   ┌───┴───┐                 ▼
   ▼       ▼            λ chat-ws     ← $connect / $disconnect only
   λ       λ                 │
 ident   chat                ▼
   ▲       │             DynamoDB
   │       ▼ SNS  ott-events-dev-topic      connections
   │  ┌────┴────┬────────┬─────────┐            ▲
   │  ▼         ▼        ▼         ▼            │
   │ SQS       SQS      SQS       SQS           │ posts to open sockets
   │ +DLQ      +DLQ     +DLQ      +DLQ          │
   │  ▼         ▼        ▼         ▼            │
   │  λ         λ        λ         λ ───────────┘
   │ notif     anal    moder    realtime
   │                     │
   └─────────────────────┘  PATCH /messages/:id  (D-115, via CloudFront)
```

**Seven functions**, each deployed and rolled back independently. **Nothing runs
when nobody is using it.**

**SNS does not invoke a Lambda here — it fills a queue, and the queue invokes
the Lambda.** An earlier version of this diagram drew the fan-out going
straight from the topic to four functions, which is a shape AWS supports and
this system deliberately does not use. Each consumer gets its own `SQS + DLQ`
pair, and the three things that buys are the whole reason the release that
introduced them exists:

- **A failure is retried and then kept.** A Lambda subscribed directly to SNS
  gets two retries over a few minutes and then the message is gone. Behind a
  queue it gets `maxReceiveCount` deliveries and then sits in a DLQ where
  someone can look at it. Release #8 redrove seven of them.
- **A slow consumer does not lose anything.** The queue absorbs a burst, and
  `visibility_timeout` is set to six times the function's timeout so a message
  is never handed to a second worker while the first is still inside its own.
- **One consumer's failure is its own.** Four queues, four DLQs, four alarms:
  `moderation` being dead for a release did not cost `analytics` a single
  event.

Two things in that diagram are newer than the rest of this document, and both
change the migration story below:

- `chat-ws` **no longer fans out.** Release #5 moved delivery off the send path
(FR-4.4) and release #5 T7 gave it a home: `realtime`, an SQS consumer, is
what posts a message to open sockets. `chat-ws` is now only a connection
lifecycle — `$connect` and `$disconnect`.
- **One service calls another over HTTP** (D-115): `moderation` asks `chat` to
retract a violating message, through CloudFront, with a shared secret. It is
the only such call in the system and it did not exist when this document was
written.

There used to be an eighth, `hello`: release #1's proof that the service module
worked end to end, kept afterwards as a dependency-free way to tell "the edge is
broken" from "a service is broken". It was **deleted on 26 Sep 2026**, because
it had no `services/hello/` tree — the only thing it ever ran was the module's
own placeholder zip, whose response literally said `"placeholder": true`. A
health probe that cannot be deployed to is not a health probe, and it was the
one exception the deploy matrix had to explain (#34).


|            |                                                 |
| ---------- | ----------------------------------------------- |
| Cost       | **< $0.50/month**, and ~$0 when idle            |
| Cold start | ~450 ms measured                                |
| Scaling    | automatic, per function                         |
| Limits     | 15 min execution, 50 MB zipped, 250 MB unzipped |


**Change this only when something forces it.** Two things might:

1. **WebSocket cost at scale** — API Gateway charges per connection-minute. At a
  few hundred concurrent users this is cents; at tens of thousands it is the
   line item that decides.
2. **A dependency that will not fit in a zip** — ffmpeg for FR-5.8's video poster
  frame (release #6) is the first real candidate. That is a *packaging* change,
   not a compute one — see the note at the end.

---



## Option B — everything on ECS

```
                    CloudFront
                         │
                    ┌────┴────┐
                    ▼         ▼
                  ALB      ALB/NLB
                    │         │  (sticky sessions)
        ┌───────────┼─────────┴──────┐
        ▼           ▼                ▼
   ╔════════╗  ╔════════╗      ╔══════════╗
   ║ ident  ║  ║ chat   ║      ║ chat-ws  ║
   ║ ×2     ║  ║ ×2     ║      ║ ×2       ║
   ╚════════╝  ╚═══╤════╝      ╚═════╤════╝
                   │ publish          │  sockets live IN the process
                   ▼                  ▲
                 SNS                  │ "which task holds B?"
        ┌──────────┼─────┬────────┐   │
        ▼          ▼     ▼        ▼   │
      SQS        SQS   SQS      SQS   │
        ▼          ▼     ▼        ▼   │
   ╔════════╗ ╔═══════╗ ╔══════╗ ╔═════════╗   ┌─────────┐
   ║ notif  ║ ║analytc║ ║moder ║ ║ realtime║──▶│ Redis   │ ← new component
   ╚════════╝ ╚═══════╝ ╚══════╝ ╚═════════╝   │ pub/sub │
        ▲ each polls its own queue             └─────────┘

        ╔═══════════════════════════════════╗
        ║   VPC + NAT Gateway — REQUIRED    ║  Supabase is outside AWS
        ╚═══════════════════════════════════╝
```



### What actually has to be built


|                                       | Effort     | Why                                                                                                                                                                                                            |
| ------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| domain, application, inbound adapters | **none**   | Rule 6 already forbids them naming a vendor                                                                                                                                                                    |
| repositories                          | none       | They take the client as an argument                                                                                                                                                                            |
| HTTP entrypoints                      | **small**  | `lambda.ts` → `server.ts`. `tools/dev-server` is already exactly this                                                                                                                                          |
| connection pool                       | small      | Lambda forces `max: 1` and `prepare: false` (Supavisor transaction mode). A container may use a real pool and session mode — **faster**, and a line to remember                                                |
| SQS consumers                         | **medium** | Lambda is *called* when a message arrives. A container must `ReceiveMessage` in a loop, with its own visibility-timeout and shutdown handling. **The handler ports unchanged; the wrapper does not exist yet** |
| **WebSocket**                         | **large**  | See below                                                                                                                                                                                                      |
| infrastructure                        | medium     | VPC, subnets, ALB, task definitions, service discovery, a NAT for Supabase egress                                                                                                                              |




### Why WebSocket is the hard part

Today API Gateway holds the connection and hands `chat-ws` an event. A container
holds the socket **in its own memory**, so:

- user A connects to task 1, user B to task 3
- `realtime` picks up a message for B — **which task is holding B's socket?**
- `ott-connections` still exists, but `connectionId` is no longer enough: it has
to record *which instance*
- and a container that dies takes its sockets with it, which is a failure mode
API Gateway absorbs today

That needs cross-instance routing — Redis pub/sub, or ECS Service Connect. **In
code it is one file**, because `ConnectionPoster` is a port and `announceMessage`
never learns what changed. In infrastructure it is a new component with its own
availability story.

#### Release #5 made this smaller, and moved where it lands

When this document was first written, the thing that needed to reach a socket
was `chat` itself — `sendMessage` called `announceMessage` inline. It no longer
does. Fan-out is `services/realtime`, a consumer, and `chat-ws` is only a
connection lifecycle.

Three consequences, and the first is the one that matters:

- **The cross-instance hop is now between two services that already talk
asynchronously**, not inside the request path of a user's send. If Redis is
slow, a message is delivered late; before, a user's `POST /messages` was
waiting on it. FR-4.4 bought that, and it happens to also be what makes this
migration tolerable.
- `ConnectionPoster` **lives in** `realtime`**, not** `chat`**.** The one file that
changes is `services/realtime/internal/adapters/outbound/`, and `chat` is not
touched at all — which is the claim this whole document rests on, now tested
once for real.
- `chat-ws` **becomes almost trivial to move**, because it no longer sends
anything. It accepts a connection, writes a row, deletes it on disconnect.
What is hard is not `chat-ws`; it is *reaching* `chat-ws` from elsewhere.



### Cost


|                                          | /month    |
| ---------------------------------------- | --------- |
| Fargate, 7 services × 0.25 vCPU / 0.5 GB | ~$53      |
| NAT Gateway                              | **$43**   |
| ALB                                      | $16       |
| ElastiCache Redis, smallest              | $12       |
| **Total**                                | **~$124** |


**Paid whether or not anyone uses it**, against under $0.50 today. That is the
number that decides this, and it breaks NFR-16 ($0 recurring) by two orders of
magnitude. Note that it went *up* since this document was written, because a
sixth service was added — Option B's cost scales with the number of services,
and Option A's does not scale with anything but use.

### When B is right

When there are enough concurrent WebSocket connections that API Gateway's
per-connection-minute charge exceeds a fixed fleet — roughly the low tens of
thousands of concurrent users — or when a long-running process is needed for
something this design does not have yet.

**Not for a demo, and not for this course.**

---



## Option C — hybrid *(recommended, if anything moves at all)*

```
              CloudFront
                   │
        ┌──────────┴──────────┐
        ▼                     ▼
  API Gateway HTTP      ALB (sticky)
        │                     │
      ┌────┴────┐                ▼
      ▼         ▼          ╔══════════╗
     λ          λ          ║ chat-ws  ║ ← holds the sockets
   ident      chat         ║ ×2 task  ║   (public subnet, public IP)
                │          ╚═════▲════╝
                ▼ SNS            │ POST /deliver  (task's own address,
        ┌─────┼────┬──────┐      │              read from ott-connections)
        ▼     ▼    ▼      ▼      │
       λ     λ    λ      ╔═════════╗
     notif  anal moder   ║realtime ║ ← moves too, and this is why
                         ╚═════════╝
```

Move **only what genuinely needs a long-lived connection**, plus whatever has to
reach it. Everything else stays where it already fits.


| Workload                                  | Shape                                    | Right home                                |
| ----------------------------------------- | ---------------------------------------- | ----------------------------------------- |
| HTTP services                             | bursty, idle most of the time            | **Lambda**                                |
| `notification`, `analytics`, `moderation` | tens of messages a day, spiky            | **Lambda** — this is what Lambda is *for* |
| `chat-ws`                                 | holds a connection for hours             | **ECS**                                   |
| `realtime`                                | must reach whichever task holds a socket | **ECS**, and see below                    |




### Why `realtime` has to come along — a correction

An earlier version of this section said "**only** `chat-ws` **moves**" and quoted
"**No NAT**". Release #5 made both of those wrong, and the reason is worth
reading rather than skimming, because it is the kind of thing that gets
discovered at apply time.

Fan-out now lives in `realtime`, not `chat-ws`. If `realtime` stayed on Lambda
it would have to reach ECS tasks holding sockets. The obvious mechanism is
Redis pub/sub — and **ElastiCache is VPC-only**. A Lambda that talks to it must
be VPC-attached; a VPC-attached Lambda loses its default route to the internet,
so reaching Supabase, DynamoDB and SNS then needs either a NAT gateway ($43/mo)
or VPC endpoints. **AGENTS rule 1 forbids creating any of the three.**

So either the rule goes, or `realtime` goes to ECS with `chat-ws`. The second is
obviously right: they are the two halves of one delivery path, and splitting a
delivery path across two compute models to save one container is how a system
acquires a failure mode nobody can draw.

### And then Redis may not be needed at all

With both on ECS in a public subnet, there is a simpler mechanism than pub/sub:
`ott-connections` already records every open connection. Have `$connect` record
**the task's own address** alongside `connectionId`, and have `realtime` POST
directly to the task that holds the socket.


|                          | Redis pub/sub                        | Address in `ott-connections`                               |
| ------------------------ | ------------------------------------ | ---------------------------------------------------------- |
| New components           | ElastiCache                          | none                                                       |
| Cost                     | +$12/mo                              | $0                                                         |
| Failure when a task dies | the row is stale; publish is a no-op | the row is stale; the POST fails and is retried or dropped |
| VPC required             | yes                                  | no                                                         |


The table already exists, the TTL sweep that handles a vanished client already
exists, and `ConnectionPoster` is a port — so which of the two is used is one
adapter, decided later, not now. **This is only available because release #5
made fan-out asynchronous**: a direct POST that fails is a late message, not a
user's send hanging.

### Cost

~$45–55/month: two small Fargate services and an ALB. **No NAT** — the tasks run
in a public subnet with public IPs and reach DynamoDB, Supabase and SQS over the
internet exactly as the Lambdas do today. **No Redis**, if the address-in-the-
table mechanism above is taken.

Still roughly half of Option B, and it isolates the one genuinely hard migration
instead of doing seven at once.

### What it costs in complexity

Two deployment models in one system: a zip-and-alias path and a
build-image-and-roll path, two sets of logs, two ways to roll back. That is a
real cost and it should be named rather than discovered.

It is a **larger** cost than this document originally implied, for a reason
that has nothing to do with ECS. `deploy-dev.yml` shipped two of seven
functions for five releases — every consumer went out by hand, and nothing said
so (ticket #34, finding F-15). The deploy matrix now covers all seven. A split
compute model would add a *second* such list, and the lesson from #34 is that
the failure mode of a deployment list is silence: the thing keeps running its
last good version, and the only evidence is behaviour nobody is watching for.

Whoever takes Option C should write the smoke test *first* —
`scripts/smoke-realtime.sh` already asserts a message reaches an open socket,
and it is transport-agnostic. It would fail the day chat-ws moved and the
delivery path did not follow. That is exactly what it is for.

---



## Recommendation

**Stay on A.** Revisit when one of these is true, and not before:

- concurrent WebSocket connections reach the low tens of thousands
- a function needs something a zip cannot carry **and** a Lambda layer will not
solve it
- a workload appears that genuinely needs to run continuously

If anything moves, **move** `chat-ws` **and** `realtime` **together (Option C)** — they
are the two halves of one delivery path, and Option C explains why separating
them drags a VPC and a NAT in behind them. Nothing else moves. `chat-ws` is the
only service whose *shape* disagrees with Lambda's; `realtime` comes along
because of where it has to reach, not because of what it is.

The thing to keep true in the meantime is cheaper than any of this: **keep**
`tools/dev-server` **working, and keep** `ConnectionPoster` **a port.** Those two
facts are what make the migration a day rather than a quarter, and both are
free today.

---



## Packaging is a separate question from compute

Lambda functions here are **zips**, not container images: esbuild bundles each
entrypoint to a single `index.mjs` of 59–127 KB, and `node_modules` is never
shipped (AGENTS rule 8).


|                 | Zip *(current)* | Container image |
| --------------- | --------------- | --------------- |
| Cold start      | **~450 ms**     | 1–3 s           |
| Size limit      | 50 MB zipped    | 10 GB           |
| Deploy          | seconds         | minutes         |
| System binaries | ✗               | ✓               |
| Needs ECR       | no              | yes             |


A container image would make a later ECS move shorter — the same image runs on
both. It is **still not worth doing pre-emptively**: it costs 1–3 seconds of cold
start on every function, every day, in a chat application, to buy an option that
may never be exercised.

**Correction.** An earlier version of this section said release #6 would force
this decision, because a video poster frame needs ffmpeg. **It does not** — that
was written without reading FR-5.8, which already says the opposite:

> FR-5.8 — *generated client-side with* `<canvas>` *before upload and stored as a
> separate image* (D-52)

And D-51 had already closed the door explicitly: *"no transcoding — ffmpeg needs

> 15 min and CPU, the one door Lambda closes"*. The design avoided server-side
> media processing on purpose, a release before anyone asked.

So **nothing currently planned needs a container image.** The trigger, if it ever
comes, would be a genuinely new requirement — server-side transcoding, virus
scanning an upload, or a binary dependency nothing has asked for yet. Until then
zips are not a compromise, they are the right answer, and the 450 ms cold start
is a benefit rather than a cost deferred.