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

Six services, their boundaries, `contract/` as the sole shared surface, "a
service writes only its own schema", dependencies pointing inward — **none of it
depends on Lambda**, and none of it would change.

Two things keep that true rather than hoped for:

- **Rule 6** (`make lint-arch-verify`): `@aws-sdk` may appear only in
  `entrypoints/` and `adapters/outbound/`. An import into a use case fails CI.
- **`tools/dev-server`** already runs identity and chat over Express with no AWS
  at all — the same `handleRequest`, the same route tables, the same
  repositories. It is the container prototype, and it is exercised every day.
  **The day it stops working is the day this document stops being true.**

---

## Option A — stay on Lambda *(current, and the default)*

```
              CloudFront
                   │
        ┌──────────┴──────────┐
        ▼                     ▼
  API Gateway HTTP      API Gateway WS
        │                     │
   ┌────┼────┐                ▼
   ▼    ▼    ▼             λ chat-ws
  λ    λ    λ                  │
 hello ident chat              ▼
              │            DynamoDB
              ▼ SNS        connections
        ┌─────┼─────┐
        ▼     ▼     ▼
       λ     λ     λ
     notif  anal  moder
```

Seven functions, each deployed and rolled back independently. **Nothing runs when
nobody is using it.**

| | |
|---|---|
| Cost | **< $0.50/month**, and ~$0 when idle |
| Cold start | ~450 ms measured |
| Scaling | automatic, per function |
| Limits | 15 min execution, 50 MB zipped, 250 MB unzipped |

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
                   ▼                  ▼
                 SNS              ┌─────────┐
        ┌──────────┼──────────┐   │ Redis   │ ← new component
        ▼          ▼          ▼   │ pub/sub │
      SQS        SQS        SQS   └─────────┘
        ▼          ▼          ▼
   ╔════════╗ ╔════════╗ ╔════════╗
   ║ notif  ║ ║analytic║ ║ moder  ║  ← each polls its queue
   ╚════════╝ ╚════════╝ ╚════════╝

        ╔═══════════════════════════════════╗
        ║   VPC + NAT Gateway — REQUIRED     ║  Supabase is outside AWS
        ╚═══════════════════════════════════╝
```

### What actually has to be built

| | Effort | Why |
|---|---|---|
| domain, application, inbound adapters | **none** | Rule 6 already forbids them naming a vendor |
| repositories | none | They take the client as an argument |
| HTTP entrypoints | **small** | `lambda.ts` → `server.ts`. `tools/dev-server` is already exactly this |
| connection pool | small | Lambda forces `max: 1` and `prepare: false` (Supavisor transaction mode). A container may use a real pool and session mode — **faster**, and a line to remember |
| SQS consumers | **medium** | Lambda is *called* when a message arrives. A container must `ReceiveMessage` in a loop, with its own visibility-timeout and shutdown handling. **The handler ports unchanged; the wrapper does not exist yet** |
| **WebSocket** | **large** | See below |
| infrastructure | medium | VPC, subnets, ALB, task definitions, service discovery, a NAT for Supabase egress |

### Why WebSocket is the hard part

Today API Gateway holds the connection and hands `chat-ws` an event. A container
holds the socket **in its own memory**, so:

- user A connects to task 1, user B to task 3
- chat publishes a message for B — **which task is holding B's socket?**
- `ott-connections` still exists, but `connectionId` is no longer enough: it has
  to record *which instance*
- and a container that dies takes its sockets with it, which is a failure mode
  API Gateway absorbs today

That needs cross-instance routing — Redis pub/sub, or ECS Service Connect. **In
code it is one file**, because `ConnectionPoster` is a port and `announceMessage`
never learns what changed. In infrastructure it is a new component with its own
availability story.

### Cost

| | /month |
|---|---|
| Fargate, 6 services × 0.25 vCPU / 0.5 GB | ~$45 |
| NAT Gateway | **$43** |
| ALB | $16 |
| ElastiCache Redis, smallest | $12 |
| **Total** | **~$115** |

**Paid whether or not anyone uses it**, against under $0.50 today. That is the
number that decides this, and it breaks NFR-16 ($0 recurring) by two orders of
magnitude.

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
   ┌────┼────┐                ▼
   ▼    ▼    ▼          ╔══════════╗
  λ    λ    λ           ║ chat-ws  ║ ← only this moves
 hello ident chat       ║ ×2 task  ║
              │         ╚═════╤════╝
              ▼ SNS            │
        ┌─────┼─────┐          ▼
        ▼     ▼     ▼      ┌───────┐
       λ     λ     λ       │ Redis │
     notif  anal  moder    └───────┘
```

Move **only what genuinely needs a long-lived connection**. Everything else stays
where it already fits.

| Workload | Shape | Right home |
|---|---|---|
| HTTP services | bursty, idle most of the time | **Lambda** |
| Event consumers | tens of messages a day, spiky | **Lambda** — this is what Lambda is *for* |
| WebSocket | holds a connection for hours | **ECS** |

### Cost

~$45–60/month: one small Fargate service, an ALB, and Redis. **No NAT** if the
task runs in a public subnet with a public IP — `chat-ws` reaches DynamoDB and
Supabase over the internet exactly as the Lambda does today.

Roughly half of Option B, and it isolates the one genuinely hard migration
instead of doing six at once.

### What it costs in complexity

Two deployment models in one system: a zip-and-alias path and a
build-image-and-roll path, two sets of logs, two ways to roll back. That is a
real cost and it should be named rather than discovered.

---

## Recommendation

**Stay on A.** Revisit when one of these is true, and not before:

- concurrent WebSocket connections reach the low tens of thousands
- a function needs something a zip cannot carry **and** a Lambda layer will not
  solve it
- a workload appears that genuinely needs to run continuously

If anything moves, **move `chat-ws` alone (Option C)**. It is the only service
whose shape actually disagrees with Lambda's, and moving it does not require
moving anything else.

---

## Packaging is a separate question from compute

Lambda functions here are **zips**, not container images: esbuild bundles each
entrypoint to a single `index.mjs` of 59–127 KB, and `node_modules` is never
shipped (AGENTS rule 8).

| | Zip *(current)* | Container image |
|---|---|---|
| Cold start | **~450 ms** | 1–3 s |
| Size limit | 50 MB zipped | 10 GB |
| Deploy | seconds | minutes |
| System binaries | ✗ | ✓ |
| Needs ECR | no | yes |

A container image would make a later ECS move shorter — the same image runs on
both. It is **still not worth doing pre-emptively**: it costs 1–3 seconds of cold
start on every function, every day, in a chat application, to buy an option that
may never be exercised.

**Correction.** An earlier version of this section said release #6 would force
this decision, because a video poster frame needs ffmpeg. **It does not** — that
was written without reading FR-5.8, which already says the opposite:

> FR-5.8 — *generated client-side with `<canvas>` before upload and stored as a
> separate image* (D-52)

And D-51 had already closed the door explicitly: *"no transcoding — ffmpeg needs
>15 min and CPU, the one door Lambda closes"*. The design avoided server-side
media processing on purpose, a release before anyone asked.

So **nothing currently planned needs a container image.** The trigger, if it ever
comes, would be a genuinely new requirement — server-side transcoding, virus
scanning an upload, or a binary dependency nothing has asked for yet. Until then
zips are not a compromise, they are the right answer, and the 450 ms cold start
is a benefit rather than a cost deferred.
