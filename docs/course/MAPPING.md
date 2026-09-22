# MAPPING — course concepts → ott-chat → what to write in the report

**This is the most important file in `docs/course/`.** It converts the architecture settled
in [`../architecture.md`](../architecture.md) into the vocabulary the course actually grades.

---

## 0. The re-framing, in one table

Brief requirement 6 says the report must *present the solutions taught in the course*. The
course teaches **Richards & Ford + Robert Martin**, not AWS. So:

| this file currently leads with | The report should lead with |
|---|---|
| Microservices, API Gateway pattern, Pub/Sub, CQRS, DLQ | **Architecture characteristics · architecture decisions · design principles** (Ch1 §1.2) |
| "we used pattern X" | **"here is the trade-off, and here is WHY"** (the two Laws) |
| a component diagram | **cohesion / coupling / connascence with numbers** (Ch3) |
| a list of AWS services | **the 8 fallacies of distributed computing, each with our mitigation** (Ch4) |

The cloud patterns stay in the report — but as **architecture patterns inside a style**
(Ch4 §4.1), which is exactly how Richards & Ford classify them. Say it that way.

---

## 1. Chapter 1 — the four dimensions, filled in for ott-chat

### Structure
**Distributed, service-based** — 6 services, 9 deployment units. Inside each service, a
**closed layered** structure: `handler → usecase → repository`.

> Both a distributed style **and** a layered style are present, at different levels. Saying so
> demonstrates the style/pattern distinction from Ch4 §4.1.

### Architecture characteristics (the "-ilities" we optimise for)

| Characteristic | Target | Where it is measured |
|---|---|---|
| **Performance** | message delivered < 200 ms p50 | NFR-1 |
| **Scalability** | ≥ 200 concurrent connections | NFR-3 |
| **Deployability** | each function deploys independently; weekly releases | NFR-12, NFR-13 |
| **Testability** | use-case logic runs with no AWS dependency | NFR-19 |
| **Evolvability** | `/v1/` + `oasdiff` — packaged clients cannot be force-updated | NFR-17 |
| **Data integrity** | application-enforced. No foreign keys and no CHECK constraints; the database keeps only what the code depends on (keys, uniques). Soft deletes keep references resolvable | D-104, D-105 |
| **Cost** | $0 recurring | NFR-16 |

**Explicitly *not* optimised for:** availability (single region, single database), security
depth (no WAF), auditability. **Naming what you did not optimise for is First-Law behaviour** —
say it before being asked.

### Architecture decisions (hard rules — a *variance* is needed to break one)

The 15 rules in [`../../AGENTS.md`](../../AGENTS.md). The three most architectural:

| Decision | Why it is a *decision*, not a principle |
|---|---|
| **The client never queries the database directly** (D-37) | breaking it removes the service layer entirely |
| **A service writes only its own schema** (D-06) | this *is* the service boundary; without it we have a Big Ball of Mud with extra network hops |
| **Authorisation never reads eventually-consistent data** (D-49) | correctness, not preference |

### Design principles (guidelines — developer judgement applies)

- Prefer asynchronous messaging between services; synchronous only when the user waits
- Prefer reading through a join over denormalising a copy
- Prefer a client-generated idempotency key over server-side de-duplication heuristics
- Keep handlers thin; business rules live in the use-case layer

---

## 2. Chapter 2 — SOLID, applied to a TypeScript + serverless system

The lecturer's own slides stress that each principle *"takes on greater significance at the
level of architectural components."* That is the level to write about.

| | In ott-chat — class/package level | In ott-chat — architectural level |
|---|---|---|
| **SRP** | one `usecase` type per operation; a repository serves one aggregate | **One service per actor.** `chat` serves the messaging actor, `analytics` serves the reporting actor (A4), `moderation` serves the system actor (A5). Analytics was split off precisely because reports change for a different reason than chat does — this is the **Axis of Change** creating an architectural boundary |
| **OCP** | `notification` dispatches through a channel interface; adding push means **adding** an adapter, never editing the existing ones (D-20) | **Adding a consumer requires no change to the publisher.** `chat` publishes `MessageSent` and does not know who listens. A fourth consumer is a new SQS subscription — zero edits to `chat` |
| **LSP** | every implementation of `MessageRepository` must honour the same contract, including the in-memory fake used in tests | the local fake and the Postgres implementation are substitutable — **this is what makes NFR-19 achievable** |
| **ISP** | `chat` depends on `ProfileReader` (one method), not on a fat `IdentityService` | small contracts per consumer keep OpenAPI schemas narrow, which keeps `oasdiff` breaking-change noise low |
| **DIP** | `usecase` depends on a **repository interface**; the Postgres implementation is injected at the handler boundary | **the dependency rule**: `handler → usecase → repository` — dependencies point inward, toward the business rules. The AWS SDK, `pgx` and the Lambda runtime are all details at the outer edge |

### The paragraph to write about DIP

> Our use-case layer imports no AWS package, no `pgx`, and no HTTP type. Dependencies point
> inward: the handler knows about Lambda, the repository knows about Postgres, and the use case
> knows about neither. This is the Dependency Inversion Principle applied as the dependency
> rule, and it is what makes the business logic testable without a cloud account.

---

## 3. Clean Architecture's five characteristics — audit of our own design

Martin's checklist from Ch1 §1.4. **Answer honestly; the honest answer scores better.**

| Characteristic | Our verdict |
|---|---|
| **Independent of frameworks** | ✅ use-case layer imports no framework. ⚠️ handlers are bound to the Lambda event shape — accepted, and isolated to one file per function |
| **Testable** | ✅ use cases unit-tested with fakes; repositories integration-tested against Docker Postgres. ⚠️ four surfaces are cloud-only → answered by the post-deploy smoke test (architecture.md §3) |
| **Independent of the UI** | ✅ three clients (browser, Tauri, Capacitor) share one API; a Swift client could be added with **zero backend change** (D-21) |
| **Independent of the database** | ⚠️ **partially violated, deliberately.** Shared Database means the schema is a coupling point. Narrowed by D-104: no foreign keys at all, so each schema can be lifted out whole. Stated as a trade-off, not hidden |
| **Independent of any external agency** | ⚠️ **partially violated, deliberately.** Supabase Auth is an external agency. Mitigated by the boundary rule: authentication is external, **authorisation is ours**, and clients never reach the database (D-37) |

> Two ⚠️ rows out of five, both conscious, both with the mitigation named. **This table is worth
> more marks than five ✅ rows would be**, because the First Law says a design with no trade-offs
> means the trade-offs have not been identified yet.

---

## 4. Chapter 4 — the 8 fallacies, each with our mitigation

**Write this as a full section of the report.** Every row is already true of the design.

| # | Fallacy | How ott-chat answers it |
|---|---|---|
| **1** | The network is reliable | SQS retries ×3 → **DLQ + alarm + redrive runbook** (D-57); consumers **idempotent** on `(event_id, handler)` (D-56); `PostToConnection` **410 Gone** deletes the stale connection; the client reconnects and re-syncs by `seq` |
| **2** | Latency is zero | The write path is **measured hop by hop** (architecture.md §1.2). The ack is moved *before* fan-out so sender latency does not grow with group size (D-07). A compiled runtime was evaluated for the ~135 ms of cold start on that path and rejected with the trade-off stated (D-68) |
| **3** | Bandwidth is infinite | Events carry a **`bodyPreview`, not the message body**. Media **never passes through Lambda** — presigned POST direct to S3 (D-17). Typing is rate-limited to 1 event / 3 s and disabled in groups ≥ 10 (D-11) |
| **4** | The network is secure | **No VPC and no trusted network** — which means we never fall into this fallacy in the first place. Every request proves identity: **seven layers, Zero Trust** (D-43). TLS end to end; `sslmode=require` to the database |
| **5** | The topology never changes | Connection rows carry a **TTL**; presence derives from `lastHeartbeat`, not from an assumed-stable socket. API Gateway cuts connections at 2 h, so the client reconnects and re-syncs by design |
| **6** | There is only one administrator | **Two providers, AWS and Supabase** — recorded as a risk in architecture.md §4, not glossed over |
| **7** | Transport cost is zero | Media is served through **CloudFront (1 TB free) rather than S3 ($0.09/GB)** — a decision made on transport cost alone (D-50). The Lambda-vs-ECS analysis turned on API Gateway **connection-minutes**, which is transport cost, not compute |
| **8** | The network is homogeneous | Three client runtimes — browser, Tauri webview, Capacitor webview — behave differently on **CORS**. Discovering this changed the domain layout (D-22, D-31) |

---

## 5. The lecturer's three exercises — answered by our architecture

Chapter 4, slide 18. **Free marks; answer them explicitly.**

### Distributed logging
Structured **JSON logs carrying a `traceId`** propagated from the client through every service
and through the SNS envelope into all three consumers (NFR-14). **X-Ray** correlates traces
across services at $0 (100k traces/month free). One log group per function, 7-day retention.
> *Trade-off named:* we have correlation, not a full log aggregation platform. A single query
> across services is not possible; the `traceId` is what makes manual correlation feasible.

### Distributed transactions
**We avoid them entirely, in two different ways — say both:**
1. **Where consistency is required, we do not distribute.** Message + conversation summary +
   `seq` are written in **one local ACID transaction** (D-41). This is why the `read-model`
   consumer was deleted: an asynchronous consumer would have created a distributed transaction
   for no benefit.
2. **Where distribution is unavoidable, we accept BASE.** Notification, analytics and
   moderation are eventually consistent — and this is *correct* there, because nobody waits for
   a statistic.
3. **And we name the boundary:** authorisation must **never** be eventually consistent, which is
   why `chat` owns `conversation_members` (D-49). *Knowing where eventual consistency is
   forbidden is the real answer to this exercise.*

### Contract maintenance and versioning
**OpenAPI, spec-first**, one spec per service, the single source of truth (D-16/24).
`/v1/` in every path from day one (D-14) because **packaged desktop and Android apps cannot be
force-updated** — old binaries call old paths for months. **`oasdiff` fails any PR that
introduces a breaking change** (D-28, deferred to the first packaged-app release). Until then
the contract holds because **backend and frontend are one language and import the same type**
(D-68) — the compiler, not a tool, prevents drift.
> This is the textbook problem the slide describes — decoupled services, different owners,
> deprecation requiring communication — and we met it with tooling rather than discipline.

---

## 6. Chapter 3 — measure our own code. This is the differentiator

Nearly every group will *describe* cohesion and coupling. **Very few will produce numbers for
their own system.** The course gives the formulas; the report should use them.

### What to measure, and how, in Go

| Metric | How | Target |
|---|---|---|
| **`Ca` / `Ce`** per module | the import graph from **`dependency-cruiser`**, which is already in CI enforcing the five architecture rules | `Ce` ≤ 20 (Ch3) |
| **Instability `I = Ce/(Ce+Ca)`** | derived | **0–0.3 or 0.7–1**; avoid the middle |
| **Abstractness `A = ma/(ma+mc)`** | exported **interfaces / types** vs concrete implementations per module | balanced |
| **Distance `D = |A+I−1|`** | derived | close to 0 |
| **LCOM4** | for each struct with methods: methods are related if they touch the same field *or* one calls the other; count connected groups | **1** |

### The expected shape of our numbers — and what it *should* show

| Package | Expected | Why |
|---|---|---|
| `internal/domain` and `shared/kernel` | high `Ca`, low `Ce` → **I ≈ 0**, high `A` | everything depends on them; they depend on nothing. Stable and abstract → near the main sequence |
| `internal/usecase` | medium `Ca`, low `Ce` | depends only on domain + interfaces |
| `internal/adapters/postgres` | low `Ca`, high `Ce` → **I ≈ 1**, low `A` | concrete and unstable — **correct**, because it is a detail |
| `entrypoints/ws` | `Ca` = 0, high `Ce` → **I = 1** | the composition root |

> If a package lands in the **middle of the instability range**, or in the **zone of pain**
> (concrete *and* stable), that is a finding to report and fix — not a failure to hide.
> **Report the before and after.**

### Connascence — where the strong forms live in our system, and why

| Where | Kind | Strength | Justification |
|---|---|---|---|
| Handler ↔ use case | **CoN** (name) | weakest | ideal |
| OpenAPI-generated types across services and clients | **CoT** (type) | weak | generated, so a rename propagates mechanically |
| `type: "sendMessage"` discriminator on WS messages | **CoM** (meaning) | medium | mitigated by generating both sides from the same schema |
| `(event_id, handler)` idempotency key | **CoM** | medium | documented as a hard rule (CLAUDE §9) because getting it wrong silently double-counts |
| Client and server both ordering by `seq` | **CoA** (algorithm) | **strong** | accepted deliberately: the alternative — ordering on the bus — would be **CoE (execution)**, which is *dynamic* and therefore worse |
| SNS `MessageAttributes` must carry `eventType` for FilterPolicy | **CoM** | medium | a FilterPolicy can only read attributes, not the body |

> **The `seq` row is the strongest paragraph available on this topic:** we traded *static*
> connascence of algorithm for the removal of *dynamic* connascence of execution. Ch3 teaches
> that dynamic connascence is worse than static — so this is not a compromise, it is the
> principle applied.

---

## 7. Architecture characteristics rating — our own version of the book's table

The book rates every style with stars. Produce the same table for ott-chat so the format is
instantly recognisable.

| Characteristic | Rating | Justification |
|---|---|---|
| **Deployability** | ★★★★★ | 9 independently deployable functions; weekly releases; ~20 s per deploy |
| **Elasticity** | ★★★★★ | Lambda scales per request; API Gateway holds the sockets |
| **Testability** | ★★★★☆ | use cases fully testable offline; four surfaces are cloud-only (architecture.md §3) |
| **Evolvability** | ★★★★☆ | `/v1/` + `oasdiff` + generated contracts; the shared schema is the limiting factor |
| **Performance** | ★★★☆☆ | ~55–80 ms warm; cold start ~150 ms, mitigated by bundle size, arm64 and a warmer |
| **Simplicity** | ★★☆☆☆ | distributed, event-driven, three client packaging targets |
| **Overall cost** | ★★★★★ | $0 recurring |
| **Availability** | ★★☆☆☆ | single region, single database, no failover — **conscious, stated** |
| **Fault tolerance** | ★★★☆☆ | consumers isolated with their own DLQs, but the core path shares one database |

> Two low ratings, both explained. **This table is where the First Law becomes visible.**

---

## 8. Trade-off register — the First Law made concrete

| Decision | Gained | Paid | Recorded |
|---|---|---|---|
| Shared Database instead of database-per-service | one migration history; cross-schema joins stay cheap; no event sync to build | deployment independence; the schema is a coupling point | D-06, narrowed by D-104 |
| Ack before fan-out | sender latency independent of group size | "sent" no longer means "received" | D-07 |
| Supabase Auth | password flows, email, OAuth for free | authentication is no longer our architecture; a second provider | D-36 |
| TypeScript instead of a compiled runtime | one language; the frontend imports backend types; one toolchain | ~135 ms of cold start on the hot path, and a bundler to maintain | D-68 |
| Hand-written client types instead of code generation | no spec files to maintain; matches what the reference production codebase does | drift is caught by review and end-to-end tests, not by a generator | D-58 |
| Lambda instead of ECS | $0 at idle; API Gateway holds sockets | cold start exists at all; 15-minute ceiling; no transcoding | D-02 |
| No VPC | $43/month and a whole layer of configuration | no network-level isolation to point at | D-42 |
| `analytics` as CQRS, `read-model` deleted | one fewer service; the unread badge is instantly correct | one fewer place to demonstrate CQRS | D-41, D-46 |
| mp4-only, ≤ 25 MB video | no transcoding pipeline, no multipart upload | a real functional limitation for users | D-51 |

> Richards & Ford: *"Programmers know the benefits of everything and the trade-offs of nothing."*
> **This table is the direct answer to that sentence.** Consider opening the report's design
> chapter with it.

---

## 9. Suggested report structure

| Ch | Content | Course source |
|---|---|---|
| 1 | Requirements — FR/NFR, actors, use cases, **traceability matrix** | requirements.md §5 |
| 2 | **Architecture characteristics** derived from business drivers | Ch1 §1.2, Ch3 §3.2 |
| 3 | **Architecture style**: distributed service-based, layered inside each service; style vs pattern | Ch4 §4.1–4.2 |
| 4 | **Architecture decisions vs design principles**, with the variance concept | Ch1 §1.2 |
| 5 | **SOLID at both levels** | Ch2 + §2 above |
| 6 | **Modularity measured** — cohesion, Ca/Ce, I, A, D, connascence, with our numbers | Ch3 + §6 above |
| 7 | **The 8 fallacies**, each with our mitigation | Ch4 + §4 above |
| 8 | **Distributed logging · transactions · contract versioning** — the lecturer's exercise | Ch4 slide 18 + §5 above |
| 9 | **Trade-off register** and the characteristics rating table | §7–8 above |
| 10 | Implementation, CI/CD, weekly release evidence | roadmap.md §1 |
| 11 | Testing — and an honest account of what serverless makes hard | architecture.md §3 |
| 12 | Task allocation table | brief item 7 |

---

## 10. What to ask the lecturer now

1. **Which architecture characteristics should be prioritised** for this project? Ch1 calls them
   the success criteria; confirming the list makes §1 above authoritative rather than assumed.
2. **Is measuring our own code with LCOM/Ca/Ce/I/A/D welcome in the report?** *(Ask so the effort
   is confirmed valuable before spending it — though the likely answer is yes.)*

---

## 11. Vocabulary check — what is actually graded

> ⚠️ **Read this file before writing any part of the report.**
> The course slides were analysed on 2026-09-21. **This course does not teach cloud patterns.**
> Its sources are **Richards & Ford, _Fundamentals of Software Architecture_ (2020)** and
> **Robert C. Martin, _Clean Architecture_ (2017)**, stated explicitly on slide 8 of Chapter 1.

### The vocabulary that is actually graded

| Course concept | Where it lives in ott-chat | Detail |
|---|---|---|
| **Architecture characteristics** ("-ilities") derived from business drivers | NFR-1…NFR-20 | MAPPING §1 |
| **Architecture decisions vs design principles** (and the *variance* concept) | the 15 hard rules in CLAUDE.md vs the guidelines | MAPPING §1 |
| **The two Laws** — everything is a trade-off · WHY over HOW | the trade-off register | MAPPING §8 |
| **SOLID at class *and* architectural level** | `handler → usecase → repository`; one service per actor; channel adapters; the dependency rule | MAPPING §2 |
| **Cohesion · coupling · connascence, with numbers** | measured on our own modules with `dependency-cruiser`: `Ca`, `Ce`, `I`, `A`, `D`, LCOM4 | MAPPING §6 |
| **The 8 fallacies of distributed computing** | every one already has a mitigation in this design | MAPPING §4 |
| **Distributed logging · transactions · contract versioning** | the lecturer's own exercise (Ch4 slide 18) | MAPPING §5 |
| **Architecture style vs architecture pattern** | style = distributed service-based + layered inside each service; CQRS/pub-sub/DLQ are *patterns within* it | MAPPING §0 |
| **Technical vs domain partitioning** | services partition by domain; layers inside a service partition technically | course/ch4 |
| **Clean Architecture's five characteristics** | audited honestly — two are deliberately violated | MAPPING §3 |
| Anti-patterns: **Big Ball of Mud**, **architecture sinkhole** | the 80/20 sinkhole rule applies to our layering | course/ch4 |

### The cloud patterns still belong — but subordinated

Microservices, Pub/Sub, message filtering, CQRS, materialized view, idempotency,
dead-lettering, least privilege, IaC, CI/CD: all real, all in the system. Present them as
**architecture patterns inside the chosen style**, which is precisely how Richards & Ford
classify them (Ch4 §4.1). Leading with them would answer a question this course is not asking.

### The differentiator

The course supplies **formulas** — LCOM1–5, `Ca`/`Ce`, instability `I = Ce/(Ce+Ca)`,
abstractness `A = ma/(ma+mc)`, distance `D = |A+I−1|`. Almost every group will *describe*
cohesion and coupling; very few will **measure their own system**. MAPPING §6 says what to
measure, how to compute it, and what the numbers should look like.

---

## 12. The defence — questions and prepared answers

**Q1. "Why Supabase? Doesn't it build the system for you?"**
> Authentication uses a managed identity provider; **authorisation** and the entire
> messaging architecture — service decomposition, realtime transport, event-driven
> processing, asynchronous consumers, deployment — are ours. The boundary is deliberate:
> identity and a database are solved infrastructure; chat architecture is not. The client
> never reaches the database directly; every business call goes through the service layer.

**Q2. "Six services share one database — where is database-per-service?"**
> We use **Shared Database** knowingly, but **there are no foreign keys at all** (D-104): each
> service keeps a local projection of the keys it references, so the coupling a shared database
> normally creates is not there. Each service owns and writes only its own schema;
> reads may join across. That ownership is a **convention enforced by review and by architecture
> lint rules, not by database GRANTs** — we chose one connection string over six (D-100). We traded deployment independence for integrity enforced by the
> DBMS, which is the right trade at one instance and one team. The first step to splitting
> for real is replacing the shared database with event sync — the schema itself is already portable.

**Q3. "How is message ordering guaranteed?"**
> Order is never derived from the bus. The server assigns `seq` at INSERT and the client
> sorts by `seq`. Slack and Discord do the same. Stronger than "we used FIFO", and free.

**Q4. "So unmoderated content already reached the recipient?"**
> Yes — **detect-and-retract**, as Zalo and Messenger do. Synchronous moderation would
> block, add latency, and couple chat to moderation.

**Q5. "Why TypeScript on Lambda, and did you consider a compiled language?"**
> We did, and measured the trade-off. A compiled runtime removes roughly 135 ms of cold
> start, which matters on the message-send path. We chose TypeScript anyway because the
> concurrency argument for a compiled language does not hold here — every concurrent
> operation in this system is I/O-bound, where the Node event loop and goroutines perform
> identically — while a second language costs the shared type contract with the React
> frontend on every change. Cold start is mitigated by bundle size, arm64 and a warmer;
> it affects p99, and NFR-1 is a p50 target. `nodejs` is also on the brief's own list.

**Q6. "Why PostgreSQL when the brief says mysql?"**
> Still a relational database as suggested. PostgreSQL gives schema-per-service and full
> UTF-8 inside the engine — two things that map directly onto this architecture. The
> `no sql` half of the brief is DynamoDB.

**Q7. "No VPC — is that not insecure?"**
> In a serverless architecture no component listens on a network port, so a VPC has
> nothing to close. The trust boundary is enforced by IAM and JWT: seven layers, from
> CloudFront OAC down to per-schema Postgres roles.

### Three things to raise before being asked
- One shared database separated by **schemas but not by roles**, and **not** one instance per service. Cost is the reason; the upgrade path is stated.
- **No** service mesh, circuit breaker, or full distributed tracing beyond X-Ray — a conscious scope decision.
- **No WAF** — the next security layer, deferred for budget, replaced for now by application-level rate limiting.

---

---

## 13. Deliverables the course expects, and how this architecture maps

A serverless design does not map onto UML by default. Plan for it:

| Expected artefact | How to produce it |
|---|---|
| Class diagram | Draw at the **logical** layer: `Conversation`, `Message`, `Membership`, `Reaction`, plus use-case types. The `domain` modules mirror these, so it is not invented. |
| Deployment diagram | Nodes are *execution environments* (Lambda runtime, API Gateway, Supabase instance); artefacts are the built binaries. |
| ERD | **One diagram per schema**, every relationship line dashed. Since D-104 there are no foreign keys at all, so **every** line is a logical reference the code asserts and the engine does not. Say so on the diagram — an ERD that looks enforced when it is not is the kind of claim this course marks down. |
| Sequence diagram | UC-01 send-a-message, using §3.2 |
| AsyncAPI diagram | For the WebSocket protocol and the 3 events — D-26 |

---
