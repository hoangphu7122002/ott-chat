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
