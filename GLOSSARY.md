# GLOSSARY — ott-chat

The ubiquitous language for this system. Code, tickets and conversation speak these
terms; **when the code contradicts a definition here, the code is wrong.** This file
is the source of truth — we change the code to follow the definition, not the reverse.

This is vocabulary, not structure. How the codebase is laid out lives in
[`ADR/ADR-001-codebase-architecture.md`](./ADR/ADR-001-codebase-architecture.md);
*why* a rule exists lives in [`decisions.md`](./decisions.md) and is cited here, never
repeated.

## How this file grows

**One feature at a time, leading the code by one step.** A ticket for a new feature
*begins* by adding that feature's terms here; the implementation is then reviewed
against them. Terms for work that is not being started yet do not belong here — this
file describes the system, it is not the roadmap.

## What earns a place

> A term belongs here when **using the wrong word would cause a wrong decision.**

*"Room" instead of "Conversation"* costs nothing — it is a different name for the same
idea. *"Delete" instead of "Retract"* causes somebody to write `DELETE FROM messages`.
The first stays out; the second is why this file exists.

## Entry shape

One sentence of definition, then the rules that follow from it. If a rule needs an
argument rather than a statement, the argument is a decision and lives in
`decisions.md`; the rule cites it.

---

## The system in one paragraph

A **user** sends a **message** into a **conversation** they are a **member** of. The
server assigns a **seq** and stores it; whoever holds an open **connection** receives
it immediately, and whoever does not receives it on their next **sync**. Others may
add a **reaction**; the sender or **moderation** may **retract** it. Nothing is ever
removed — it is **soft-deleted**.

---

## People

#### User
Someone with an account. One account, one person.

- Authentication is Supabase's (D-36); **authorisation is ours** — see *Authentication*
  and *Authorisation* below, which are not the same word.
- A user is identified everywhere by a UUID, never by an email address.

#### Profile
The user record this system owns: display name, avatar, email.

- Created **in the same transaction as the account**, by a trigger on signup. An account
  without a profile cannot exist (D-36).
- A profile is the **only** place a display name lives. Nothing copies it — renaming
  must appear everywhere at once (FR-1.3), which a copy would break.

#### Cover photo
The banner across the top of a profile (FR-1.16, D-167): one optional wide image, 3:1,
that the person chose and framed, shown on their own profile and on anyone's profile page.

- A property of the **profile**, in `identity.profiles.cover_url`, not a kind of message
  attachment and not an avatar: `null` means the client draws its flat brand colour.
- Set only from an uploaded object under the person's own `avatars/users/<id>/` prefix
  (`PATCH /me { coverKey }`), never from a pasted URL, and removed with the account.
- Cropped and resized in the browser to 1500 x 500, by the same crop editor that frames an
  avatar. Not the same word as **cover** in "cover the frame" (a crop that fills it).

#### Display name
What other people see. 1–50 characters after trimming.

- Not unique. Two people may share one; the UUID is what distinguishes them.

#### Contact
Since D-120, a **friend** as seen in the contact list: `GET /contacts` lists friends.

- Before D-120 it was a directed edge with no acceptance step (`identity.contacts`, no
  longer read). Those edges migrated to pending friend requests.

#### Friend request
One user asking another to be friends (D-120). Pending until the recipient **accepts**
or **declines**, or the sender **cancels**.

- At most one **live** (pending or accepted) request per pair. Asking twice is
  idempotent; asking someone who already asked you **accepts** theirs.
- Asking yourself is invalid.

#### Friend
Someone whose friend request was accepted, either way round. Mutual by construction.
Unfriending ends it for both.

#### Block
One user refusing another (D-120). Ends any friendship and pending request between the
two. While it stands, neither can send the other a friend request or open or send in a
direct conversation with them — refused 403 with `reason: BLOCKED`, the same either way,
so a block is never announced, and in a direct conversation it also silences typing, presence
(`online: false`), reactions and read receipts (D-159). Groups are unaffected. Unblocking does not restore the
friendship.

#### Friend suggestion
Someone the caller may know, offered on the friends page as "people you may know" (D-160). A
friend of one or more of the caller's friends, ranked by how many (the **mutual count**).

- **Mutual friends are the only signal** — never presence (that is the friends list's, D-181), conversations or the phone book.
- Never the caller, a friend, someone with a pending request either way, someone blocked
  either way, or a deleted account. A declined or cancelled request does not exclude.
- A suggestion is a stranger: it carries the display name and avatar, never the email.

---

## Where conversation happens

#### Conversation
A channel messages belong to. Either **direct** or a **group** — never both, and a
conversation never changes kind.

- Owned by the chat service, including its membership (D-49): a permission check must
  never read replicated data.
- Carries a **summary** — the last message's `seq`, a preview, and when — written in
  the same transaction as the message (D-41). This is what the conversation-list screen
  reads; it never aggregates over messages.

#### Direct conversation
A conversation between exactly two users, who must be **friends** (D-159): opening one, and
sending or forwarding into it, is refused 403 `NOT_FRIENDS` between people who are not. What
was said stays readable; only new content is refused, and sending resumes when they are
friends again.

- **At most one per pair, ever.** Enforced by a normalised key built from both ids in
  sorted order, so (An, Bình) and (Bình, An) are the same conversation.
- Has no name and no owner; it is named by whoever the other person is.

#### Group
A conversation with a name, an owner, and any number of members.

#### Invite link
A group's way of adding people who are not already known to the owner: `https://<origin>/join/<token>`
(FR-2.12, D-176). A secret token whose **SHA-256** is all that is stored, so it is shown once, when the
owner makes it. A group has **at most one live link**; it expires (7 days unless the owner says
otherwise), may allow only so many joins, and is revoked or replaced by the owner. Whoever opens it and
confirms becomes a [Member](#member) from that moment; someone already in is not counted again.
Revoking it removes nobody. Not the same as adding a member (FR-2.3), which names a person.

#### Friend QR
A person's own link, `https://<origin>/add/<token>`, drawn as a QR (FR-1.17, D-175). Scanning or opening
it shows that person's profile; *Add friend* there is an ordinary [friend request](#friend-request).
One current token per person; regenerating it kills the old one.

#### Member
A user who is currently in a conversation.

- Membership is the **authorisation input**: being a member is what permits sending and
  receiving. Removing a member takes effect immediately, with no replication lag (FR-2.4).
- Carries `joined_at_seq`: **a member sees nothing sent before they joined** (FR-4.3).
  Set from the conversation's head at the moment of joining, so no call site can forget it.
- Leaving is a soft delete. The messages they sent stay.
- **A member who leaves (or is removed) becomes a [former member](#former-member)**, who keeps
  reading what was said up to the moment they left (D-163). Added back, the **first** join's
  `joined_at_seq` still applies, so they see everything, the gap included.

#### Former member
A user who left a group or was removed from it. **Read-only**: they read messages with
`seq <= left_at_seq` (the conversation head at the moment they left) and above their floor; they
cannot send, are delivered nothing new, get no notification and no unread count, and do not see
the member list. The thread stays in their list marked **left**, until they delete it from their
own list. Not a [member](#member): authorisation to write or receive still needs a live
membership (D-163, FR-4.5).

#### Owner
The member who may administer a group: rename it, add and remove members.

- A group always has exactly one. An owner who wants to leave **must transfer ownership
  first** (FR-2.5) — the deletion sweep blocks rather than guessing.

#### Role
What a person may do in the system beyond being a user: zero or more, held at once, granted
and revoked (`identity.account_roles`, D-161). *User* is everyone and is never stored.

- A role is a name, a rank and a set of **permissions**; code checks a permission, never a role
  name (`domain/role.ts`).
- You grant or revoke only a role ranked **strictly below** your own, and never your own roles.
- Revoking ends the grant (`revoked_at`); the account is untouched.

#### Administrator
A person holding the role `admin`: they may open the admin app, read system statistics and act on
accounts and moderation (D-125, D-161). **Not an Owner** — an Owner administers one group; an
Administrator administers the system, and neither implies the other.

- **Granted to an existing account, by a Superadmin**, found by email (FR-1.13, D-161). No
  account is created by granting. Granting an Administrator again changes nothing.
- An Administrator sees who the others are but cannot grant, edit or remove them.
- Every grant, revoke and refused attempt is a row in `identity.admin_audit`.

#### Superadmin
The role above Administrator: manages the Administrators (add, edit roles, remove) and reads
their audit (D-161).

- **Made only by an operator** (`identity.bootstrap_superadmin`), never by an endpoint or the app.
- **Immutable**: nobody — themself included — revokes, edits, locks, unlocks or deletes one;
  the service answers 409 and the database refuses every other path.
- There is always at least one active Superadmin.

#### Sign-in code
The 6-digit one-time code emailed to an account's address (Supabase email OTP), which a person
types to finish signing in.

- **Google always ends with one** (FR-1.2, D-155): the session Google's redirect creates is not a
  sign-in. The client discards it and counts only the session that verifying the code creates.
  Until then the person is *waiting for the code*, not signed in.
- The emailed-code link inside the password screen uses the same code.
- It proves the address can receive mail now. It is **not a second factor the server enforces**:
  the API does not know how a token was obtained (D-155).
- A new code may be requested 60 seconds after the last one; the hosted project caps all emails
  at 30 an hour.

---

## What is said

#### Message
One unit of content a user sent. Its **content** is fixed once sent, with one exception: the
sender may **edit** a `text` message for a short while (below).

- Has exactly one **content type**: `text`, `image`, `video` or `document`.
- Correcting a photo means retracting and sending again; only text can be edited.

#### Edit
The sender changing the text of a `text` message they sent (FR-5.12, D-149).

- **A change to a message, never a new one.** Same id, same **seq**; `edited_at` is set and the
  bubble shows "(edited)". Nothing that counts messages counts it again.
- **The sender only**, within 15 minutes of **sending** (configurable), and never on a retracted
  message. Saving the same text changes nothing.
- No earlier version is kept.

#### Mention
A member of a group named in a `text` message by its sender (FR-5.13, D-149).

- **Stored with the message** as who and where in the text, as the sender picked them — never
  found again by searching the text for a name.
- Only a **current member** other than the sender, in a **group**. Notifies the person
  (a `mention` notification, FR-8.4) and marks their conversation in the list until they read it.

#### Content type
Which kind a message is: `text`, `image`, `video`, `document`, `audio` (a voice message) or `poll`.
A **reaction is not a content type** — it is attached to a message, not sent as one.

#### Voice message
A message of kind `audio` (FR-5.14, D-168): a recording of the sender's voice, at most 5 minutes
and 10 MB. It has **no body**; like an image it carries a media block, which for audio also holds
its length (`durationMs`) and a **waveform** (`peaks`, 40 to 64 integers 0..255) taken while it was
recorded. Recorded **tap-first** (tap to start, tap to stop into a draft you can play before
sending; hold-to-record is only a shortcut). Never transcribed, so it is never scanned by
moderation. Not a *call*: nothing is live, and a call blocks recording because the call owns the
microphone. Called "voice message", never "voice note" or "audio message", in the UI and the code
(the content type value is `audio`).

#### Poll
A message of kind `poll` (FR-5.17, D-179): a **question** (its `body`), **2 to 10 options**, whether a voter may
choose **one or several**, whether it is **anonymous**, and optionally a **close time**. Its creator can close
it by hand; nobody else can. A **vote** is a person's whole choice on a poll, replaced as a whole when they
change it; an **anonymous** poll shows counts and your own choice, never who chose what. Not a reaction (a
reaction is one emoji on any message) and not editable or forwardable. Called "poll", never "survey" or
"vote message"; a *vote* is the verb, a *tally* the counts.

#### Link preview
The card under a `text` message that contains a web link (FR-5.16, D-178): the site, a title and a short
description, fetched **by the server** (never by the reader's device) when the message is first rendered and
cached by URL. It has **no image**, by decision. It is not a *file attachment* and not part of the message:
nothing about it is stored on the message, and the same link shows the same card to everyone until the cache
expires.

#### System message
A message the server writes into a group's history when the group changes — created,
members added or removed, a member left, renamed, avatar changed, owner transferred,
message pinned or unpinned, a call ended (D-121, D-144, D-153). Kind `system`, **not a content type**: no user can send one, it is never
unread, never notified, never moderated and never counted as content. Written in the
same transaction as the change, so it takes a **seq** like any message. Carries ids,
never names.

#### Call
A live voice or video exchange between **exactly two people** in a direct conversation (FR-14, D-153).
The media goes peer to peer; the backend only relays the handshake.

- Named by a **call id**, a UUID the caller makes up. The same id keys the signalling and the call log.
- Both people need the app open: there is no ringing of a closed app yet (E20).
- Not a group feature. A group has no call.
- **Signalling** is the handshake (invite, ringing, accept, offer, answer, candidates, hang-up) relayed over the chat
  socket. It is never stored; the only durable trace of a call is the **call log**.

#### Call log
The **system message** (`call_ended`) a direct conversation gains when a call ends: "Voice call, 3:12", "Missed call",
"Call declined". Written once, by the **caller's** client, idempotent on the call id (which is its `client_msg_id`).
The caller is the `actorId`; each side reads the same event in its own words (the callee *missed* it, the caller got
*no answer*).

#### Forwarded message
A message created by copying another into a conversation the forwarder is also in. A
**new** message — new id, new `seq`, sent by the forwarder — that remembers the id of
the **original**, always the first link of a chain. The original's id is never sent to
a client; only that the message is forwarded.

#### Pinned message
The one message a conversation keeps at the top of its thread, shared by every member.
Any current member may pin or unpin; each change is written as a **system message**.
Disappears from the thread when the pinned message is retracted.

#### Conversation preference
A member's own **pin**, **mute**, **archive** and **mark-unread** of a conversation in their list. Per member, never
per conversation: nobody else sees it, it writes no message and takes no `seq`. Muting
changes presentation only — the unread count stays exact. An **archived** conversation sits in
an Archived section until a new message arrives (FR-2.11); **marked unread** is a manual flag that
opening the conversation clears; neither is a message nor changes the count.

#### Deleted conversation (from my list)
A member's own **hide-and-clear** of a conversation (FR-2.9, D-158): it leaves their list and
their history in it is cleared, for them alone. Not leaving: a group member stays a member and
still receives it, and the other people see nothing change. A newer message brings the
conversation back with only what came after. Stored as `hidden_at` + `cleared_before_seq` on the
membership, never as `deleted_at` (that means *left or removed*).

#### Reaction
An emotion attached to a message by one user.

- **One per user per message.** Reacting again replaces; reacting with the same one
  again removes. The primary key carries this rule, not the application.
- Stored as a **code** (`heart`), never a character (`❤️`). A stored character is a
  rendering decision frozen into data, and it cannot be counted by type (FR-6.5).

#### Received (in statistics)
A message another user sent in a conversation you were a member of, on a day you were a member —
the figure beside "sent" on the statistics page (D-150).

- **Not Delivered.** Delivered is a device's acknowledgement; this is a count derived from
  membership and the conversation's totals, and says nothing about any device having got the message.
- Never stored per recipient (that would be one write per member per message): the conversation's
  total minus what you sent there, summed over the days you belonged. Day-granular, and it starts
  counting at deploy.

#### Reply
A normal message that carries a pointer to the message it answers (FR-5.7) — the
**original**. Not a thread and not a new content type: it is sorted by its own **seq**
like any message, and the original stays where it was.

- The original must be in the **same conversation** and sent **after the replier
  joined**; the use case checks it, since no foreign key does (D-104).
- What a reply quotes (sender, a short preview, retracted or not) is read with the reply,
  never stored on it. A reader who joined after the original is never shown it through a
  quote.

#### Retract
Hide a message from everyone while keeping a trace of it. A retraction wins over an edit.

- **Never a hard delete.** The row stays, keeps its `seq`, and is marked retracted with
  who did it and why.
- Either the sender (FR-5.6) or moderation (FR-7.2) may retract. The message is
  already delivered by then — that is the accepted cost of moderating after the fact
  rather than blocking before it.

#### Moderation
The automated consumer that may retract a message no user asked to retract (FR-7.1,
FR-7.2) — not a person, and not a review queue.

- Acts on a list of **banned terms**, a business decision a moderator made, not
  something this system computes or a value an operator configures per request. Since
  D-187 an admin edits part of that list (FR-7.4); those terms are refused **before**
  the message is stored, like the built-in English ones, rather than retracted after.
  A DB term matches **whole words**, not a substring of a longer word (D-187).
- Detect-and-retract is **one step, not two.** "Flagged" (FR-7.1's wording) is not a
  state anything stores in between — there is no queue holding a message for a human
  to confirm before it disappears. Reading "flagged" as a separate, persisted state
  would be a wrong decision: it is not one.

#### Moderation review
An admin's verdict, **after the fact**, on a message moderation retracted (FR-7.3, D-152) —
not a step before the retraction, and not what makes it happen.

- Three verdicts: **approved** (the removal was right), **rejected** with a reason (it is
  doubted), and **pending** (an earlier verdict withdrawn). Only a rejection for
  *wrongRetraction* — "the message was fine" — **restores** the message; the other reasons
  are recorded and it stays retracted.
- **Restore** clears the retraction and nothing else: the message keeps its `seq`, so it
  returns to where it was said.
- Only a *moderation* retraction can be reviewed. A sender retracting their own message
  (FR-5.6) is not moderation, and no admin undoes it.
- Every verdict is a new row; the newest is the state. It is chat's own audit
  (`chat.moderation_reviews`), not `identity.admin_audit`.

---

## Order and state

#### seq
Where a message sits in the order of everything ever said.

- **Assigned by the server at INSERT.** A client never generates one.
- The **sole** authority on display order. Not send time, not arrival order, and
  explicitly **not the event bus** (D-48).
- Globally monotonic, which is what makes it double as the cursor for **pagination**
  (page backwards from a `seq`, never `OFFSET`) and for **sync** (everything after a
  `seq`).
- A retracted message keeps its `seq`.

#### client_msg_id
A UUID the client generates *before* sending, so it can recognise its own message again.

- Makes a retry **idempotent**: if the acknowledgement is lost and the client sends
  again, the server returns the message it already has rather than creating a second
  one (D-08).
- Unique per conversation, not globally.

#### Sent / Delivered / Read
Three different claims, and they are not interchangeable.

- **Sent** means *stored durably and given a `seq`*. It does **not** mean anyone
  received it. The acknowledgement is sent before fan-out, so how long it takes does
  not depend on how many members a conversation has (D-07).
- **Delivered** means a recipient's device acknowledged **having stored** the message —
  after a push or a sync, whether or not the conversation is open (D-166). Not "arrived
  on a socket", and not "was shown".
- **Read** (the word on screen is **Seen**) means a recipient saw it. Reading implies
  delivered: `delivered >= read` for every member, always.
- **Read receipts can be turned off per person** (FR-3.9, D-173), and that is mutual: you then see no Seen from anyone. Sent and Delivered are never hidden, and the numbers below are recorded either way; only what is shown changes.
- Delivered and read are recorded as **one number each per member** — how far they have
  got — not as a row per message (D-09). They are per **user**, not per device: reading
  on a phone clears the badge on a laptop, and the first device to acknowledge delivers it.
- **A cursor says that, never when.** There is no per-message, per-recipient time, so
  nothing in the app shows one (unlike WhatsApp's *Message info*).
- **In a group, a message is Delivered / Seen when *every other live member* is** — the
  minimum of their cursors; a member who left is not counted (D-163). The status is
  drawn under the sender's **newest** message only. "Seen by N" is the partial case, and
  the sheet behind it lists the other members as Seen, Delivered, Not yet delivered.

#### Connection
One open WebSocket session.

- A user may hold several at once, across several devices. Every one of them receives
  every message.
- A connection is transient and may vanish without notice. Durability comes from the
  message being stored, never from the connection.

#### Device
One installed copy of the Android app that is registered to be sent **phone notifications**, identified by its FCM registration token (FR-8.5, D-189), or one browser's **Web Push subscription** (FR-8.6, D-191). Not a **connection**: a connection is a live socket and vanishes; a device is a standing registration and is retired on sign-out, when the person switches push off, when FCM says the token is dead, or when the account is deleted.

- A token is a physical install, so it belongs to whoever registered it last. A person has at most 10 live devices; the oldest is retired first.
- A **phone notification** is sent per person who has **no open connection** (never per device of someone who has one), and per device they have registered. It is not the in-app notification record (FR-8.1), which exists either way.

#### Notification type
What a **phone notification** is about, as the person switches it on or off in Settings (FR-8.7, D-193): **message**, **mention** (someone @mentions them: outranks a *group's* mute, never a 1:1 mute), **social** (a friend request received, and being added to a group) and **reaction** (off by default). A fifth option, **hide content**, is not a type: it swaps the text of a message or mention for "New message". The choice is stored per person on the server (**notification preferences**), so it holds for every **device**. Not the notification record's `type` column (FR-8.1, FR-8.2), which says what an in-app row is.

- Each type has its own Android **notification channel** (messages, mentions, social, reactions, and calls, reserved for FR-14), so the person can also silence one in Android's own settings. A channel's importance cannot be raised after it is created, so it is chosen once.
- Every notification carries a **tag** (a conversation, a mention in it, a message's reactions, a friend request, a group): a repeat with the same tag replaces the one on screen instead of stacking.

#### Web Push subscription
One browser's standing offer to be pushed to: the endpoint a push service gave it (`PushManager.subscribe`) with the two keys that let the server encrypt for it, registered as a **device** with provider `webpush` (FR-8.6, D-191). It is how the iPhone Home Screen app and desktop/Android browsers get a **phone notification** while the app is closed, as the FCM token is for the Android app. The server's handle for it is the hex SHA-256 of the endpoint; the endpoint must be on a known push service (an SSRF guard). Not the tab-level notification (D-190), which an open page raises itself.

- It belongs to whoever registered it last, and is dropped on sign-out, when the person switches it off, when the push service answers 404/410, or when the VAPID key pair is rotated (a subscription is bound to the key it was made with). It counts toward the cap of 10 devices.
- iOS gives it only to the Home Screen app, and only after a tap on a Settings switch.

#### Online
A person is **online** when one of their connections has a heartbeat within the last two
minutes (FR-3.4); that window is decided server-side and is the only definition (D-10).
Presence is shown reciprocally: only between friends who both share last seen / online and
neither has blocked the other (D-173, D-159); a person who is hidden, blocked or offline all
read the same, as *offline*.

#### Friends online
The *Online (N)* section at the top of the friends list (FR-3.10, D-181): the caller's own
friends who are online. The initial list is pulled (`GET /presence/friends`) and then kept
current by a `PresenceFrame` pushed on a friend's **first connection** and **last
disconnection** (a second device changes nothing, and a reload that reconnects within 8 s
announces nothing). Re-pulled every 60 s while the screen is visible as the safety net.

#### Sync
How a client catches up on everything it missed: *give me everything after this `seq`*.

- The same mechanism covers being offline, a dropped packet, and a second device
  (FR-9.3). There is one answer, not three.

---

## Lifecycle

#### Soft delete
Marking a row as gone instead of removing it. Every table has `deleted_at`, and
**every query filters it** (NFR-10).

- There is no hard delete anywhere in this system, and no `ON DELETE CASCADE` — a
  cascade could only ever fire in the situation this rule forbids (D-101).

#### Account deletion
A saga across services, not a cascade and not a transaction (D-147).

- identity marks the account deleted and says so (`AccountDeleted`); chat, analytics,
  notification and media each erase their own data, idempotently, and report back;
  the sign-in is removed last.
- **What the account said is kept**, under the name **"Deleted user"**. A group's history
  belongs to the group, not to whoever is still a member of it. Files are the exception:
  the message is retracted and the object deleted.
- A group the person owned passes to its longest-standing member, or closes when nobody
  else is in it. It never blocks the deletion.

#### Rate limit
How many times one person may do one thing in a window, e.g. `chat.send`: 300 a
minute. Counted **per user** (a user id, never an IP), in the owning service's own
database; **refused** with 429 and `retryAfterSec`, never silently dropped.

- A refused message is **not lost**: the sender's client keeps it, shows "Retrying…",
  and resends the same `clientMsgId` (FR-11.2, D-148).
- API Gateway's throttle is a different thing: it counts all callers together, per
  route, and protects the bill rather than a person. Call that one the *edge throttle*.
- The counters are the one place besides the outbox that is **pruned by hard delete**:
  a counter records no one's words and has no history worth keeping (D-148).

---

## Two words that are not synonyms

#### Authentication
Proving who you are. **Supabase's job** (D-36).

#### Authorisation
Deciding what you may do. **Ours**, in every service, on every call.

- Authorisation must never read eventually-consistent data (D-49). This is the reason
  the chat service owns its own membership instead of learning about it from an event.

---

## AI Gateway (D-142)

#### AI Gateway
The single edge service (`services/ai`) that coordinates calls to third-party AI providers
(OpenAI and Google Gemini, selected via `AI_PROVIDER`), tracks spend against budgets, and enforces user privacy consent.

- Other services access AI capabilities only through ports; no service directly invokes vendor SDKs.
- Never stores raw user prompts, message content, or auth tokens in cache or logs.

#### Usage Ledger
The transactional record (`ai.usage_ledger`) that tracks atomic quota reservation, actual
micro-USD settlement, and token consumption per caller and feature.

- Every call reserves quota before execution and settles or cancels after the call completes.
- Unsettled reservations expire after 60 seconds (TTL) and are reaped automatically.

#### Kill Switch
A fail-closed SSM Parameter Store switch (`/ott-chat/<env>/ai-kill-switch-...`) that instantly disables
an AI feature or all AI traffic without requiring code deployment.

- Defaults to fail-closed: missing credentials or upstream errors disable the feature immediately.
- Cached locally for at most 30 seconds to protect SSM read quotas.

#### AI Consent
Explicit user opt-in for third-party processing of their messages by generative AI features.

- Moderation is platform-safety enforcement and requires no user consent.
- Generative features (smart reply, summarize, embedding, transcription) require active consent matching or exceeding the current privacy notice version.
- Revoking consent takes effect immediately on subsequent AI requests.

#### Translation
An on-demand generation of a message's body into a target language (`vi` or `en`) via the AI Gateway.

- Never called for retracted, deleted, or non-text messages.
- The caller must be a member of the message's conversation and the message `seq` must exceed `joined_at_seq`.
- Short-circuits with zero provider calls when the text is already with high confidence in the target language.
- Cached for 24 hours keyed by model and sha256 of the normalized prompt. Does not persist raw text to long-term storage or client IndexedDB.

#### Summary
An on-demand, privacy-preserving synthesis of a conversation segment (`fromSeq` to `toSeq`) via the AI Gateway.

- Only members of the conversation may request it, bounded strictly by `fromSeq > joined_at_seq` and a window of at most 200 messages.
- Filters out all retracted, deleted, system, and attachment messages before constructing the prompt.
- User identities are anonymized to deterministic labels (`Speaker 1`, `Speaker 2`, ...) before leaving the chat service seam, preventing PII transmission and enabling cross-member cache sharing.
- Cached for 24 hours keyed by model and sha256 of the prompt. Never persisted in client IndexedDB.

#### AI Assistant (@ottAI)
An on-demand contextual reply to a conversation message containing `@ottAI`, generated via the AI Gateway (`smart_reply` feature, D-156).

- Triggered only after the user's message is stored and assigned a `seq`, never inline on the `sendMessage` write path (preserving FR-4.4 and NFR-1).
- Enforces caller membership and `seq > joined_at_seq` on both the trigger message and the preceding context window (up to 20 live text messages fetched via `historyBefore`).
- Filters out soft-deleted, retracted, system, and attachment messages, and anonymizes all participants to deterministic `Speaker N` labels before leaving the chat service seam.
- Cached for 24 hours in `ai.result_cache` by SHA-256 prompt hash so other members viewing the same `@ottAI` reply incur zero additional provider calls. Held only in client RAM (`aiResultsStore`), never persisted to `chat.messages` or client IndexedDB, and purged immediately if the trigger message is retracted.

---

## Backups (D-151)

#### Backup
One complete, restorable copy of one database, taken at one instant: every table's dump **and**
the manifest that lists them, in our own S3 bucket. The manifest is written last, so **a run
without a manifest is not a backup** — and a database with no backup newer than 26 hours is
"missing" (alarm), whatever else was written.

- Not the provider's own recovery: Neon's 6-hour restore window and Supabase's (absent) Free-plan
  backups are the provider's, in the provider's account, and are never called backups here.
- Data only. The schema is the migrations in git (D-129); a restore applies them first.

#### Dump
The `COPY` text of one table, gzipped — one object per table, one row per line. A backup is
made of dumps; a dump alone says nothing about whether the rest of the database was captured.

#### Restore drill
Restoring the newest backup into a scratch database and comparing every table's row count with the
manifest's. Passing it is the only proof that a backup is one; run it monthly (`make db-restore-drill`).
