# Plan — Release #8: activity statistics

**FR-6.** The write half has existed since release #5 and has been quietly
correct ever since; this release is the first one that is mostly about
**reading what is already there**.

---

## 0. What already exists, and it is more than it looks

`services/analytics` has been consuming `MessageSent` and `ReactionAdded` off
the bus since release #5 T3, rolling them into two tables:

```
analytics.daily_user_activity    day · user_id
    messages_sent · text_count · image_count · video_count
    document_count · reactions_given

analytics.daily_reactions        day · reaction
    count
```

Aggregated **per day at write time**, not at read time. That is what makes this
release small: the queries are `SELECT … GROUP BY day`, with no joins, no
windowing and no scan of a message table.

| FR | | What it needs | State |
|---|---|---|---|
| 6.1 messages per day per user | **M** | `daily_user_activity.messages_sent` | data ready — needs an endpoint |
| 6.2 daily active users | **M** | `COUNT(*) … GROUP BY day` on the same table | data ready — needs an endpoint |
| 6.3 distribution by content type | **M** | the four `*_count` columns | data ready — needs an endpoint |
| 6.5 reaction counts by type | **S** | `daily_reactions` | data ready — needs an endpoint |
| 6.7 figures survive a replay | **M** | `processed_events` (D-56) | **done, proven in production** |
| 6.4 most active groups | **S** | **no `conversation_id` dimension exists** | needs a table and a writer change |
| 6.6 new registrations per day | **S** | `identity.profiles.created_at` | cross-schema read — allowed, see below |

### FR-6.6 is not the boundary problem it looks like

D-06 says it plainly: *a service writes only its own schema, **but may read and
join across**.* Reading `identity.profiles.created_at` is a declared read
through the `external-tables.ts` pattern that `notification` and `analytics`
already use for `public.processed_events` — only the columns actually queried
are declared, and a test checks they still exist. No event, no new publisher, no
new component.

### FR-6.4 is the only real work

`MessageSentEvent` **already carries `conversationId`** — `moderation` reads it.
What is missing is a place to put it: `daily_user_activity` has no conversation
dimension. So FR-6.4 needs a second rollup table, a migration, and one more
`INSERT … ON CONFLICT DO UPDATE` in the writer.

**It cannot be backfilled.** Events already consumed are gone from the queue, so
the chart starts at deploy time and says so. Say it in the report rather than
letting a reader assume the system has been counting all along.

---

## 1. One service, two entrypoints — not a second service

The roadmap says *"`analytics` + `analytics-query`"*. **That wording predates a
pattern this repository has since grown**, and the plan here differs from it
deliberately.

`analytics` gets an **HTTP entrypoint alongside its SQS one**, exactly as `chat`
has `http` and `ws`. What that buys, and what it does not cost:

| | |
|---|---|
| Separate Lambda, separate `live` alias, independent rollback | **kept** — `ott-analytics-dev` (read) and `ott-events-dev-analytics` (write) are two functions |
| Read and write scale and fail independently | **kept** — that is the CQRS claim, and it is about deployables, not repositories |
| A second service tree, contract package, tsconfig aliases, Terraform module | **avoided** |
| Reading `analytics.*` as *someone else's* schema | **avoided** — it reads its own |

The separation that matters is at the **deployable**, and it survives. A second
service tree would add machinery to express something the entrypoint split
already expresses.

> Update `docs/roadmap.md` when this lands, so the row and the reality agree.

---

## 2. Tickets

Same shape as #3–#7: a seam alone, then parallel, then prove it.

```
T0  seam — the statistics contract + every route, 501     ← alone, MERGED first
     ├── T1  the four reads that need no new data   (FR-6.1, 6.2, 6.3, 6.5)
     ├── T2  the conversation dimension             (FR-6.4)
     ├── T3  new registrations per day              (FR-6.6)
     ├── T4  web: the statistics page
     └── T5  infra: the HTTP entrypoint             (plan only)
              ▼
         T6  prove it on the deployed stack, then tag v8.0.0
```

### T0 — the seam
`services/analytics/contract/api/statistics.ts`: the DTO for each of the six
endpoints, and `routes.ts` declaring **all six at once**, each answering 501
with its ticket. One handler file per ticket below, so no two tickets open the
same file — the lesson from releases #6 and #7, where that was the whole of the
conflict.

Also `application/ports.ts`: a `StatisticsReader` port. The use cases are thin
enough that the port is most of the design.

### T1 — the four reads that need no new data
`GET /analytics/messages-per-day`, `/dau`, `/by-kind`, `/reactions`. A date range
(default 30 days, FR-6.1's acceptance criterion), a repository that queries the
two existing tables, and the DTOs T0 declared.

**Nothing here writes.** If a use case in this ticket needs a write, the ticket
is wrong.

### T2 — the conversation dimension (FR-6.4)
A migration adding `analytics.daily_conversation_activity (day, conversation_id,
messages_sent)`, the hand-written Drizzle table beside it, the
`INSERT … ON CONFLICT` in `AnalyticsWriter.apply`, and
`GET /analytics/top-groups`.

Keep the replay guarantee (FR-6.7): the new write happens in the same
claim-and-increment as the existing ones, or replay stops being safe for the new
table only — which is the kind of partial correctness nobody notices.

The conversation's *name* lives in `chat.conversations`. Joining to it is a
cross-schema read (D-06), same pattern as T3.

### T3 — new registrations per day (FR-6.6)
`external-tables.ts` declaring the two columns of `identity.profiles` this
query touches, the query, and `GET /analytics/registrations-per-day`.

Read `services/notification/internal/adapters/outbound/store/external-tables.ts`
first: it explains why this belongs there and not in `schema.ts`, and the
reasoning is the ticket's own rationale.

### T4 — web: the statistics page
Charts for the six figures. Read `.claude/skills/frontend`. This is the first
page in the app that is not about a conversation, so it gets its own module.

No new charting dependency unless one is genuinely needed — six line and bar
charts over ≤30 points each is not a reason to add a library, and the bundle is
served from CloudFront on every page load.

### T5 — infrastructure
One entry in `local.services` (`services.tf`) with `route_keys` for
`ANY /api/v1/analytics/{proxy+}`, `needs_supabase = true`, everything else
false. The `deploy-dev.yml` matrix gains a leg — **that file now covers every
function and must keep doing so** (#34, F-15).

**Plan only; a human applies** (D-70).

### T6 — prove it
Against the deployed stack, not locally. Send a message, react to it, wait for
the consumer, and watch each figure move. Then tag.

`scripts/smoke-realtime.sh` and `scripts/smoke-moderation.sh` are the model. A
third script belongs here: **statistics are the one feature where being wrong
and being broken look identical from the outside.**

---

## 3. Three things that will bite

**A day is already a timezone, and it is UTC.** `domain/day.ts` slices the
first ten characters off `occurredAt`, which publishers mint with
`toISOString()`. The comment calls that "no timezone arithmetic to get wrong",
and for a *writer* it is right. For a *reader* in Asia/Ho_Chi_Minh it means
everything between **07:00 local and midnight** counts toward the previous
day's bar. Demo at 9pm and the message lands on yesterday.

This cannot be fixed at read time: a day-granular aggregate cannot be
re-bucketed into another timezone — the information is gone. So it is a T0
decision with exactly two honest answers:

1. **Label the charts UTC.** Zero code, zero risk, and the report says why.
2. **Bucket by `Asia/Ho_Chi_Minh` in `dayOf`.** Correct for the audience, and
   it makes rows written before the change sit in a different timezone from
   rows written after — in the same column, with nothing marking the boundary.

**Take (1) unless someone argues for (2).** A mixed-timezone column is a defect
that survives the course; a chart axis labelled UTC is a sentence.

**A gap is not a zero.** A day with no activity has **no row**, so a naive query
returns 29 points for 30 days and the chart silently closes the gap. Generate
the date series and left-join, or fill client-side — but decide once, in T0's
DTO, rather than twice and differently.

**FR-6.1 says "per user" and the endpoint is public to any signed-in caller.**
One user's message count is another user's business only if the requirement says
so. Decide in T0 whether `/messages-per-day` is *mine* or *everyone's* — and if
everyone's, that is a privacy decision that belongs in `docs/decisions.md`, not
in a handler.

---

## 4. Before starting

Release #7 is tagged `v7.0.0`. Ticket **#56** is open against `chat` — a member
added to a group never sees the first message after they join (FR-2.3
off-by-one). It does not block this release, but it does affect what the numbers
mean, because a message nobody can read still counts.
