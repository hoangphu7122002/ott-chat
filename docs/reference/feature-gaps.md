# What a Zalo-class messenger has that this one does not

Written for: the team, and §6 of the report.

Every row below was checked against [`../requirements.md`](../requirements.md)
— 53 functional and 20 non-functional requirements — so nothing here restates
something already scoped. The external evidence comes from a cited research pass
(sources named inline); everything about *this* system comes from reading it.

**How to read the "Weight" column.** A gap is *architecture-bearing* when closing
it forces a new component, a new data store, a new consistency or security
property, or a new failure mode. Those are the ones worth arguing about in a
software-architecture report. A gap that is only a screen and a table is marked
*low* — it may still matter to a user, it just does not change the drawing.

---

## 1. Identity and access

FR-1 covers email + password registration, sign in/out, profile, password change
and reset, token refresh, and authorisation on every call. That is a complete
*email-password* story and an incomplete *identity* story.

| Gap | Weight | Why |
|---|---|---|
| **Social sign-in (Google / Apple / Facebook)** | **low** | Supabase GoTrue ships these as configuration, not code — `[auth.external.*]` in `supabase/config.toml`. No new component, no new token path: the same JWT arrives, verified the same way. Cheap to add and genuinely expected by users |
| **Phone + OTP sign-in** | medium | This is how Zalo actually onboards. It adds an SMS provider (cost, rate limits, a new external dependency that can be down) and makes the phone number a second identity key — which then wants deduplication against email accounts |
| **Two-factor authentication** | medium | A second factor changes the session model: a token can be valid and still insufficient. Supabase supports TOTP enrolment, so the server work is small; the design work — when to re-challenge — is not |
| **Session / device management** ("you are signed in on 3 devices, revoke this one") | **high** | FR-9.1 allows several devices and nothing lists or revokes them. Needs a session registry keyed by device, and revocation has to reach a **stateless** JWT — which means either short expiry plus a deny-list, or a lookup on every call. That is a real consistency decision, and it is the same table mobile push will need for device tokens |
| **Account deletion, user-initiated** | medium | `identity.account_deletions` exists and NFR-10 makes everything soft-delete, so the mechanism is half-built. What is missing is the *user-facing* path and the GDPR-shaped promise attached to it: a deadline, and a definition of what "deleted" means when analytics rollups deliberately reference nothing (D-104) |
| **Data export** | low | One endpoint that walks the same tables. Worth having because "the data is yours" is cheap here and expensive to retrofit into a schema that was not designed for it — and this one was |

> **Recommendation.** Add social sign-in (an afternoon, visible in a demo) and
> session/device management (architecture-bearing, and it shares a table with
> push). Leave phone-OTP out and say why: an SMS provider is a recurring cost,
> and NFR-16 fixes recurring infrastructure at $0.

## 2. Conversation basics

FR-2, FR-3 and FR-4 cover groups with owner/member roles, membership changes,
real-time delivery, ordering, history, presence, typing, and delivery/read state.
What is missing is mostly *organising* a long list of conversations — which is a
problem you only get once the app is used for more than a demo.

| Gap | Weight | Why |
|---|---|---|
| **Unread count per conversation** | low | `conversation_members.last_read_seq` already exists; the count is `max(seq) - last_read_seq`. Genuinely missing from the API, genuinely cheap |
| **Mute / archive / pin a conversation** | low | Three boolean-ish columns on membership and a filter. No new component. **Pin and mute shipped (FR-2.8, D-144)**: `pinned_at`/`muted_at` on the membership row, ordered by the server; mute is presentation only, so the notification routing rule in the row below is still open. Archive is not built |
| **Mentions (`@name`)** (**shipped, FR-5.13, FR-8.4, D-149** — stored ranges, a `mention` notification, an '@' badge) | medium | Not a rendering feature — it is a *notification routing* rule ("notify me even if the conversation is muted"), so it lands in the same place as FR-8 and has to survive the mute flag above |
| **Group invite links** | **high** | A link is an unauthenticated entry point that grants membership. Needs a token with expiry, revocation, and a decision about approval — and it is the first place in this system where possessing a URL grants access to data. That is a new security property |
| **Group roles beyond owner/member** (admin, restricted) | medium | FR-2.7 has two roles. A third means a permission matrix rather than an `if`, and `MemberRole` is currently a two-value parser in `domain/` |
| **Leaving vs deleting a conversation** | low | FR-2.5 covers leaving a group. Nothing covers "remove this direct conversation from my list", which is a different operation on a shared row |

## 3. Messaging

FR-5 covers text, image, video, document, reactions, retraction and reply. The
gaps here are the two that change data shape.

| Gap | Weight | Why |
|---|---|---|
| **Message search** | **high** | A separate storage tier, not a query. Discord runs ~40 Elasticsearch clusters, fed **asynchronously off the send path** through a queue — a second write path, and an eventual-consistency gap between "delivered" and "findable". The sharding key must be chosen up front: Lucene caps an index near 2 billion documents, and retrofitting a routing key means reindexing everything. **At this project's scale Postgres full-text search is enough**, and saying so — with the number at which it stops being enough — is a better report section than building the cluster |
| **Message editing** (**shipped, FR-5.12, D-149** — sender only, 15 minutes, no history; `MessageEdited` is its own event) | medium | FR-5.6 retracts; nothing edits. Editing makes message content *mutable*, which breaks two things this design leans on: the denormalised `last_message_preview` maintained by a trigger, and any client that assumed a `seq` identifies immutable content. Needs an edit history if "edited" is to be auditable |
| **Forwarding** (**shipped, FR-5.10, D-144** — `forwarded_from_id`, always the first link) | medium | Trivial to implement and it creates a **provenance** requirement: once a message can travel, "who started this" becomes a question abuse reporting has to answer. Under E2EE the researched answer is cryptographic traceback (Tyagi, Miers, Ristenpart — CCS 2019); in a plaintext system it is a `forwarded_from` column, which is worth adding *when forwarding ships*, not after |
| **Read-receipt and last-seen privacy** | **done (FR-3.9, D-173)** | Two reciprocal toggles; chat still records every cursor and only the members response, the read fan-out and presence are filtered |
| **Voice messages** | **done (FR-5.14, D-168)** | Was low: `chat.messages.kind` is a domain-owned list (D-105), so `audio` was a domain change and a deploy, no migration for chat. The real work was client-side recording and the player |
| **Disappearing messages** | medium | Retention becomes a per-conversation property, and it collides head-on with NFR-10 ("no record is ever hard-deleted"). One of the two has to give, and deciding which is a report-worthy paragraph |
| **Link previews** | **done (FR-5.16, D-178, D-180)** | Was medium: the server fetching a URL a user supplied is **SSRF**. Answered without an egress proxy or a VPC: an address allow-list, one pinned resolution per hop, every redirect re-validated, 512 KB / 3 s / HTML-only caps, in the existing chat Lambda; the card has no image (hotlinking tracks the reader; proxy-storing would put an untrusted image through Lambda against rule 10). |
| **Polls** | **done (FR-5.17, D-179)** | Low-medium: a new content kind with a votes table. The one trap was single choice, which the schema cannot hold (D-105) and so lives in the vote use case behind a per-poll row lock; the live tally reuses the reaction pattern. |
| **Scheduled send / drafts** | low | Drafts are client-side. Scheduling needs a timer, which on this architecture means EventBridge — a new component for a small feature |

## 4. Safety

FR-7 scans message text after sending and retracts violations. That is content
moderation. There is no *user-level* safety at all.

| Gap | Weight | Why |
|---|---|---|
| **Block a user** | medium | Changes every delivery decision: fan-out, contact search, group add, presence. It is a filter that has to be applied consistently in several places, which is exactly the kind of rule that ends up applied in four of five |
| **Report a message or user** | **high** | And this is the finding worth reading twice: **a report endpoint that accepts a client-supplied message body is forgeable**. A malicious recipient can fabricate a message and frame the sender. The researched fix is **message franking** — a *sender-side* cryptographic commitment carried in the send path, stored by the provider, revealed at report time — which gives verifiable attribution. Even in a plaintext system, "store the server's own copy and report by id, never by body" is the same lesson at a tenth of the cost |
| **Rate limiting / anti-spam** | ~~high~~ **closed by D-148** (FR-11, NFR-21) | *(As found:)* No NFR covered it. Every endpoint here is an unauthenticated-to-authenticated funnel with no cost ceiling, and the account is billed per Lambda invocation. This is the cheapest high-weight gap on the page: API Gateway throttling is configuration, and a per-user send limit is one column |

## 5. Platform reach

| Gap | Weight | Why |
|---|---|---|
| **Mobile push notifications** | **high** | See §6 — it is a new trust boundary, not a delivery detail |
| **Voice / video calling** | **high** | **1-1 calls between two people with the app open: built (FR-14, D-153).** Peer-to-peer WebRTC, signalled over the chat socket that already exists, public STUN, and TURN *rented* from Cloudflare's free tier rather than run — which is what kept NFR-16's $0. **Still missing: ringing a closed app (E20; needs FCM/VoIP push, §6), group calls (needs an SFU), screen sharing** |
| **Offline send queue** | medium | FR-3.8 gives duplicate-free resend and the client draws optimistically, so the hard half is done. What is missing is durability across a *reload*: a queued message currently lives in memory |

---

## 6. Push notifications are a trust boundary

The app server hands the notification payload to FCM or APNs, and **that provider
can read it**. Measured across 21 Android secure-messaging apps (PoPETs 2024,
peer-reviewed): **11 leaked metadata** to FCM — 10 user identifiers, 7
sender/recipient names, 2 phone numbers — and **4 leaked message content**.

Naive integration leaks by default. The correct shape is **push-to-sync**: the
push carries only a notification id, and the client fetches the content from this
system's own authenticated endpoint.

What that adds here: a device-token registry with rotation and invalidation (the
same table §1's session management wants), a decision about which of a user's
devices got the message over the socket and which need a push — which reads
`last_delivered_seq` and therefore touches FR-3.7 and FR-9.3 — a fetch-by-id
endpoint, and a client background-fetch path with failure modes the web app has
never had (Android Doze, iOS's ~30-second window, and what to show when the fetch
fails).

---

## 7. End-to-end encryption is a fork in the road, not a feature

This is the most report-worthy finding, and the conclusion is that **we should not
build it** — but the reasoning is the valuable part.

E2EE demotes the server to a relay that must be assumed compromised. RFC 9420
(MLS, Standards Track 2023) is explicit: the delivery service "is only expected to
reliably deliver messages", and application messages carry no plaintext the server
can read.

Applied to what is already planned here:

| Already planned | What E2EE does to it |
|---|---|
| `ott-moderation` scanning message text (FR-7) | **impossible** — no plaintext exists server-side |
| Server-side message search | impossible; the index must be built on-device |
| FR-6.3, distribution by content type | impossible over message bodies |
| Link previews | impossible server-side |
| FR-9.3, delta sync of history from the server | **impossible** — a newly linked device receives history as an encrypted bundle from the *primary device*, a device-to-device path this system has no shape for |
| Server-side fan-out to group members | gone — the sending client encrypts and transmits once **per recipient device** |
| `conversation_members` as the membership record | insufficient — membership becomes a protocol. Under MLS every change is a Commit opening a new epoch that the server must totally order; under Sender Keys (what WhatsApp and Signal actually ship) removing one member invalidates **all** sender keys and the group starts over, O(n²) pairwise ciphertexts |

And three components that do not exist: an **Authentication Service** binding
identities to public keys, a **key directory / prekey service**, and **per-device
identity keys** — where FR-9.1's multi-device support currently assumes one
identity per user.

> **The decision cannot be deferred.** Server-side moderation, server-side search,
> link previews and content analytics are each individually incompatible with a
> later E2EE migration. Building them is choosing *against* E2EE, whether or not
> anyone writes that down.

**This project chooses against it, deliberately**: FR-6 (activity statistics) and
FR-7 (moderation) are graded requirements from the brief, and both require the
server to read message content. E2EE would make the brief's own requirements
unimplementable.

That sentence is the trade-off, and it is worth more in a report than a partial
implementation would be.

---

## 8. What to actually add

Ranked by value per hour, not by interest.

| | Why now |
|---|---|
| **Rate limiting** (NFR) | Highest weight per unit of work on this page. No NFR covers it, every endpoint costs money per call, and API Gateway throttling is configuration |
| **Block + report by message id** (FR-7.x) | Halves the safety gap, and "report by id, never by body" is the franking lesson at a tenth of the cost |
| **Social sign-in** (FR-1.x) | Configuration in Supabase. Visible in a demo, near-zero architecture |
| **Unread counts** (FR-3.x) | The column already exists |
| **Session / device management** (FR-1.x) | Architecture-bearing, and it shares its table with mobile push |
| **Message search** — Postgres FTS | One index. The report section writes itself: *here is where a separate tier becomes necessary, and here is the number* |

Explicitly **not** doing, each with its sentence for §6 of the report: end-to-end
encryption (§7), voice and video calling (a TURN relay breaks NFR-16), phone-OTP
sign-in (an SMS provider is a recurring cost), and disappearing messages (collides
with NFR-10, and the collision is more interesting than the feature).
