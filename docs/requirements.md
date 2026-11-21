# REQUIREMENTS — OTT messaging system (Zalo-like)


**Version:** 1.17 · **Date:** 2026-11-20
**Status:** four points awaiting confirmation from the lecturer — see §9.

> Deliverable of **stage 1** of the five stages the brief mandates
> (*requirement → design → code → test → deploy*). It feeds
> [`architecture.md`](./architecture.md) and is the basis for acceptance testing.
>
> §0 below is the brief itself — **the single place it is restated.**
>
> **Every feature must cite an FR id in its commit message and PR.** That is the
> traceability evidence for the *requirement* stage.

---

## 0. The brief — binding vs suggested

**Course:** Software Architecture · HK1 2026–2027 · class MH_CO5185_LOP_1 (graduate)
**Task:** build an OTT system modelled on Zalo.

### Functional — binding
1. Manage **accounts** and **group lists**
2. **1-to-1** and **group** chat, five content types: `text`, `image`, `video`, `document`, `emotion`
3. **Statistics on user activity**

### Process — binding
4. All five stages: **requirement → design → code → test → deploy**
5. **Release modules to the Cloud weekly**
6. The report must **present the solutions taught in the course**

### Organisational — binding
7. 3–4 members, with a leader and a **task-allocation table**
8. **Week 2** register the group · **Week 11** submit the report · **Week 12** grading

### Technology — explicitly only "suggested"
The heading reads *"Công nghệ và báo cáo **đề xuất**"*, and every list ends in `…`:
`Java spring boot, mysql, no sql, nodejs, aspx,…` · frontend `mobile` **or** `web`.

→ Treat as a *safe* list, not a constraint. The runtime (`nodejs`) is **on** the list; we
deviate on two points — **PostgreSQL** and **Supabase** — and each has a prepared
one-sentence justification in [`course/MAPPING.md`](./course/MAPPING.md) §12.

---

### Three places where the wording carries weight

1. **Requirement 5 is CI/CD, not a feature.** It inverts the order of work: infrastructure
   first, deployment running from week 3. The GitHub Actions history *is* the release log.
2. **Requirement 6 is where the marks sit.** The brief says *solutions **taught in the
   course***, not the best architecture. See §6.
3. **Requirement 4 grades "test".** Serverless makes four of six test surfaces cloud-only.
   That is a real weakness and §8 states how it is answered.

---
---

## 1. Scope

### 1.1 Objective
Build an OTT messaging system that lets users register accounts, add contacts, create
groups, and exchange multimedia messages in real time, while also reporting on user
activity. The system is delivered as a **web application** and, later, as **packaged
desktop and Android applications built from the same React codebase**.

### 1.2 Actors

| Id | Actor | Description |
|---|---|---|
| **A1** | Guest | Not signed in. Can only register and sign in |
| **A2** | User | Signed in. The primary actor |
| **A3** | Group Owner | An A2 with admin rights over groups they created |
| **A4** | Admin | Views system-wide activity reports |
| **A5** | System | Automated: moderation, notification, aggregation |

### 1.3 Out of scope — stated explicitly

Stated plainly to bound the work inside nine weeks and to prevent misunderstanding
during grading:

- Voice and video **group** calls, screen sharing, and ringing a **closed** app (push, E20). *One-to-one voice and video calls between two people who both have the app open are in scope: FR-14, D-153.*
- End-to-end encryption
- Payments, wallets, money transfer
- Sticker store, emoji marketplace
- Push notifications to mobile devices (FCM/APNS) — notifications are in-app and by email
  only. *The notification service is written as channel adapters so push can be added
  without a rewrite (D-20).*
- Full-text search across message history
- **Video transcoding** — uploads are restricted to `.mp4` (H.264) instead (D-51)
- **Resumable/multipart upload** — the 25 MB video cap makes it unnecessary (D-51)
- Code signing / notarisation of the packaged apps (D-35)
- A native Swift or Kotlin application — the packaged apps are the same React codebase
  wrapped by Tauri and Capacitor (D-21). Native clients remain possible later **without
  any backend change**.

> **No longer excluded:** multi-device use. A user may be signed in on web, desktop and
> Android at once. The design already supports it — `connections` is keyed by user and
> read state is per user, not per device (D-18).

---

## 2. Functional requirements

**M** = Must (binding, from the brief) · **S** = Should · **C** = Could · **W** = Won't.

### FR-1 · Account management  *(brief item 1)*

Authentication is delegated to Supabase Auth (D-36). **Authorisation** — every access
decision in the system — is built by the team. The report must draw this line explicitly.

| Id | Requirement | Built by | Priority | Acceptance criteria |
|---|---|---|---|---|
| FR-1.1 | Register with email + password | Supabase | **M** | New email → account created **and a profile row created in the same transaction** (DB trigger). Duplicate email → clear error. The form is *Create a new account*, a button inside the password sign-in screen *(D-155)*; the admin app has none |
| FR-1.2 | Sign in and sign out | Supabase | **M** | The first screen offers exactly two choices, *Continue with Google* and *Sign in with email and password* *(D-155)*. Correct credentials → JWT issued; incorrect → an error that does not reveal whether the email exists. An emailed 6-digit code is a link inside the password screen. **Google always ends with an emailed code:** the OAuth session is discarded on this device and only the session the correct code creates is signed in; a wrong or expired code, a rate limit and a reload each leave the person on the code step with a plain message |
| FR-1.3 | View and edit profile (display name, avatar) | **team** | **M** | After saving, the new name appears in every conversation *(satisfied naturally: clients join on `profiles`, no denormalised copy)* |
| FR-1.4 | Change password | Supabase | **S** | Requires the current password |
| FR-1.5 | Search users by email or name | **team** | **M** | Returns matches without exposing other users' full email addresses |
| FR-1.6 | Contacts: add / remove | **team** | **M** | After adding, the person appears in the contact list |
| FR-1.7 | Password reset by email | Supabase | **S** | *(raised from C — it now comes for free)* |
| FR-1.8 | **Token refresh without re-login** | **team** (client) | **M** | A packaged app stays signed in across restarts; the refresh token lives in OS secure storage |
| FR-1.9 | **Authorisation enforced on every API call** | **team** | **M** | Every endpoint except register/sign-in rejects a missing or invalid JWT; group admin endpoints reject a Member |
| FR-1.10 | **Delete my own account** *(D-147)* | **team** | **S** | Profile settings → *Delete account* → a dialog that names what is lost and asks the person to re-type their account email. A wrong email changes nothing. After confirming: signed out at once, sign-in no longer works, and everyone else sees "Deleted user". An admin account is refused |
| FR-1.11 | **An admin deletes an account** *(D-147)* | **team** | **S** | Admin Accounts page → *Delete*, with an optional reason. Refused for yourself and for another admin; audited in `identity.admin_audit`. The row shows the deletion's progress per service and, if a step failed, why; *Retry deletion* re-drives it |
| FR-1.12 | **Account deletion is a saga across services** *(D-147)* | **team** | **S** | identity marks the account deleted and emits `AccountDeleted` through its outbox in one transaction. chat, analytics, notification and media each erase or anonymise their own data and report back; every step is idempotent and safe to redeliver; the sign-in (`auth.users`) is removed last, only when all four reported. Messages stay, under "Deleted user" (those carrying a file are retracted and the file deleted). A group the person owned passes to its longest-standing member (FR-2.5), or closes when nobody else is in it. A step that gives up is visible to an admin before it reaches a dead-letter queue |
| FR-1.13 | **A superadmin manages the admins; nobody removes a superadmin** *(D-154, D-161)* | **team** | **S** | Roles are additive (admin, superadmin); a person may hold several, and *user* is everyone. Admin *Admins* page: each person with role badges (granted by, since), a search, and — for a **superadmin only** — *Add by email*, *Edit roles* and *Remove*, each confirmed first, plus a paginated read-only *Recent role changes*. Grant needs an **existing** account (404 *No account has this email*; none is created) and is idempotent; a superadmin target is refused (409 *SUPERADMIN_PROTECTED*). Removing ends the role, never the account. **Nobody — the superadmin included — revokes, edits, locks, unlocks or deletes a superadmin**, and nobody changes their own roles; no endpoint or UI can make a superadmin (an operator does, D-161). An admin sees the list read-only. Every change and every refused attempt on a superadmin is audited in `identity.admin_audit` in the same transaction. The admin app signs in like the web *(D-155)*: *Continue with Google* (ending with an emailed code) or email and password (emailed code as a link), and **has no way to register**; a signed-in non-admin sees only the refusal screen, naming their email |
| FR-1.14 | **A Zalo-like friends area** *(D-160)* | **team** | **S** | *Danh bạ* is a menu — *Friends (N)*, *Friend requests* (a badge for the incoming count), *Blocked* — beside the page it points at; no groups entry (no group invitations). Friends: header *Bạn bè (N)*, a filter box (ignores case and accents), A–Z / Z–A, letter headers, a `…` per row (*View profile*, *Message*, *Unfriend* and *Block*, each asking first), empty states. Blocked: who I blocked with *Unblock*, an empty state; unblocking refreshes the friends, requests and suggestions lists. **Nothing on these screens shows who is online** |
| FR-1.15 | **People you may know** *(D-160)* | **team** | **S** | `GET /api/v1/people/suggestions?limit=20` (max 50): friends of my friends, most mutual friends first, each with `mutualCount`; never me, a friend, a pending request or a block either way, or a deleted account; mutual friends are the only signal; the query is bounded and metered (`identity.suggestions`). The friends page lists them with *Kết bạn* / *Đã gửi lời mời* and "N bạn chung"; absent when there is nothing to suggest |
| FR-1.16 | **A profile cover photo, and a crop editor that lets me choose what to keep** *(D-167)* | **team** | **S** | Profile → *Add cover* / *Change cover* / *Remove cover* (asks first) beside the photo's controls; the banner at the top of my profile card, and of anyone's profile page, shows the cover and falls back to today's flat colour. A cover is uploaded like an avatar (`POST /me/cover/upload-url` → presigned POST under `avatars/users/<me>/`, then `PATCH /me { coverKey }`; 512 KB, JPEG/PNG/WebP, 429 past 20 an hour) and deleted with the account. The avatar, a group's photo and the cover share one crop editor: drag, wheel / trackpad pinch / touch pinch / slider / `+` `-` to zoom 1x to 4x, *Fit* (whole photo) and *Fill*, *Rotate* 90 degrees, *Reset*; the photo never leaves the frame; the true shape (circle, soft square, 3:1 banner) over a dimmed ring; live previews at 96 and 40 px, or a mini banner; arrow keys move. The file is cropped and resized in the browser (512 px square; 1500 x 500) |
| FR-1.17 | **Add a friend by my QR code** *(D-175)* | **team** | **S** | Contacts → *QR code*: my personal QR, which encodes `https://<web origin>/add/<token>` (192-bit token, one per person), with *Copy link* and *Regenerate* (asks first; the old QR and link stop working at once; 10 an hour). Opening the link, scanning it (web: the camera, `BarcodeDetector` where the browser has it and jsQR where it does not, e.g. Safari on iPhone; both lazy chunks) or pasting it opens that person's profile (`GET /users/by-qr/:token`, 60 attempts a minute, every attempt counted), whose *Add friend* is the **ordinary friend request** (FR-1.6): a block answers `BLOCKED`, 60 requests an hour, idempotent, one they sent first is accepted. **One 404 for every link that cannot be used** (malformed, unknown, regenerated, owner's account deleted). macOS shows the QR and opens a pasted link. The Android app has no native scanner: it uses the same camera path as the web (D-175). The token is deleted with the account |

### FR-2 · Group management  *(brief item 1)*

Owned by the **chat** service, not identity (D-49) — membership is an authorisation input
and must never be read from eventually-consistent data.

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-2.1 | Create a group with a name | **M** | The creator becomes Group Owner (A3) |
| FR-2.2 | List my groups | **M** | Lists every group the user belongs to |
| FR-2.3 | Add members to a group | **M** | A3 only; a new member sees messages **from the moment they joined**. Added back after leaving, they see everything they could before **and what was said while they were away** (FR-4.5, D-163) |
| FR-2.4 | Remove members from a group | **M** | A3 only; the removed user receives no further messages **immediately** — the check reads the chat service's own table, with no replication lag. They keep reading, read-only, what was said until then (FR-4.5, D-163) |
| FR-2.5 | Leave a group | **M** | Any member may leave; an A3 must transfer ownership first. *(An A3 who deletes their account, FR-1.12, hands the group to its longest-standing member, or closes it when alone — D-147.)* |
| FR-2.6 | Rename the group, change its avatar | **S** | A3 only |
| FR-2.7 | Roles: Owner / Member | **M** | A Member cannot call group admin APIs |
| FR-2.9 | Delete a conversation from my own list | **C** | Per member, like Zalo: the conversation leaves **my** list and my history in it is cleared; the other people keep theirs and a group member stays in the group. A new message from anyone brings it back with only what was said after the deletion. Deleting again clears what arrived since (D-158) |
| FR-2.8 | Pin and mute a conversation in my own list | **C** | Pinned conversations sort first (max 5, newest pin first); muted ones drop the unread badge's emphasis and out of the title total. Per member — nobody else sees it; read state and the unread count are untouched by mute (D-144) |
| FR-2.10 | A direct conversation is for friends only | **M** | Opening one, sending into it and forwarding into it are refused 403 `NOT_FRIENDS` between people who are not friends; the conversation and its history stay readable, and sending resumes when they are friends again. A blocked pair is answered `BLOCKED` first (D-159, amending D-120) |
| FR-2.11 | **Archive a conversation and mark it unread, in my own list** *(D-171)* | **C** | Per member, like pin and mute (FR-2.8), on the same membership row; nobody else sees either. **Archive** moves the conversation from the main list into an *Archived* section (closed until opened), drops its pin and takes it out of the unread total; a **new message of any kind brings it back** to the main list (derived by the list query from the head recorded at archive time, so the send path writes nothing), and pinning it unarchives it. **Mark as unread** sets a manual flag (a dot and bold title, the unread count untouched) that **opening the conversation clears**; marking read clears it too. Deleting the conversation from my list (FR-2.9) clears both. One call, `PUT /conversations/:id/preferences` `{ archived?, markedUnread? }`, rate-limited per user as `chat.preference` (D-148); web and macOS |
| FR-2.12 | **A group invite link** *(D-176, D-177)* | **team** | **S** | Group info → *Invite link* (owner only): create, regenerate, revoke. The link is `https://<web origin>/join/<token>`; the token is 192 bits from a CSPRNG and **only its SHA-256 is stored**, so the link is shown **once**, when it is made (regenerate for another). One live link per group; it expires after **7 days by default** (1 to 365 days, or never) and may carry a **maximum number of joins** (1 to 10 000). Opening it asks first; *Join group* adds a Member whose `joined_at_seq` is the head at that moment (FR-4.3) with a *joined with the invite link* line. **Idempotent** for someone already in (no use counted, no second line). **Refused**: revoked, expired, used up, malformed, unknown, group gone, or the owner has blocked the joiner, all as **one 404**; someone the owner **removed** gets 403 `REMOVED_FROM_GROUP` (the owner can add them back). The use count moves by one conditional `UPDATE` under a row lock, so N people racing for the last place produce exactly one member. Join: 30 attempts an hour per person, every attempt counted; manage: 30 an hour. **Revoking removes nobody.** Join approval by the owner is **not built** (D-177). macOS: an *Invite link* sheet on the group's header, and the QR sheet opens a pasted group link |

### FR-3 · One-to-one chat  *(brief item 2)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-3.1 | Send and receive messages in real time | **M** | An online recipient sees the message without reloading |
| FR-3.2 | View conversation history, paginated | **M** | Scrolling up loads the previous 50 messages, keyed by `seq` — never `OFFSET` |
| FR-3.3 | Correct message order within a conversation | **M** | Displayed by the server-assigned `seq`, not by arrival order |
| FR-3.4 | Online / offline presence | **S** | Across a block (either direction) the answer is `online: false` (D-159). Correct within 2 minutes; client heartbeat every 60 s, pull-based (D-10); a **friend's** change is also pushed (FR-3.10, D-181) |
| FR-3.5 | Typing indicator | **C** | Never relayed across a block, in either direction (D-159). Appears while the other party types, clears after 3 s. Rate-limited to 1 event / 3 s; **disabled in groups of 10 or more** (D-11) |
| FR-3.6 | Messages sent while the recipient is offline still arrive later | **M** | On next sign-in every missed message is present |
| FR-3.7 | **Message status: sending → sent → delivered → seen** | **S** | Shown under the sender's **newest** message only, the same rule for a direct conversation and a group (D-166): *Sent* (stored), *Delivered* (the device of **every** other live member has acknowledged storing it), *Seen* (every other live member has read it); partial progress is "Seen by N", and a group's per-person Seen / Delivered / Not yet delivered is one tap away, **names without times** (a cursor cannot give them). Delivered is a device acknowledgement of a stored `seq`, sent after a push or a sync whether or not the thread is open. Across a block no read or delivery receipt is announced (D-159). Implemented as `last_delivered_seq` / `last_read_seq` on membership (D-09), `delivered >= read` always. Read state is shared across a user's devices. *The setting to hide your own receipts is FR-3.9 (D-173): cursors are always recorded, what is shown is filtered; "Seen" then means every member who shares read receipts has read it.* |
| FR-3.8 | **Duplicate-free send with optimistic display** | **M** | The client generates `client_msg_id` before sending; a retry after a dropped ack does not create a second message (`UNIQUE (conversation_id, client_msg_id)`) (D-08) |
| FR-3.9 | **Privacy toggles: Show read receipts, Show last seen / online** | **S** | Two switches in Settings > Privacy, each saved on the tap, default on. **Reciprocal (WhatsApp rule)**: with *read receipts* off, others get no Seen for you **and you see no Seen from others** (you still see Sent and Delivered, which are never hidden); with *last seen / online* off you read as offline to others and see nobody else's presence. **Groups**: a member with receipts off, or any member when you have them off, is **excluded** from "Seen by N" and from the Seen minimum (never waited for), and is shown in the detail sheet only as a count of people whose receipts are off; if nobody is left the status stops at Delivered. **Voice-message played state is unaffected** (per browser, not synced, D-168). Chat **always records** `last_read_seq` / `last_delivered_seq` (unread counts need them); only the `/members` response, the `ReadFrame` audience and `GET /presence/:userId` are filtered. The flags live on `identity.profiles` and reach chat in `ProfileChanged`, so a change applies within one outbox run (about a minute, seconds when identity wakes its relay). Existing block rules (D-159) stay. D-173, D-174 |
| FR-3.10 | **Friends online, with push** | **S** | The Friends screen (*Danh bạ*) opens with an **Online (N)** section, a green dot beside each, and the other friends below. **Only friends** — never a stranger — and only the people the caller may see: no block either way, and neither side hiding last seen / online (reciprocal, D-173); anyone else reads as offline. **Initial state by pull**, `GET /api/v1/presence/friends` → `{ online: [userId] }`, rate rule `chat.presenceFriends` (120/min). **Changes by push**: when a person's **first** connection opens or their **last** one closes (a second device changes nothing) chat publishes `PresenceChanged`, and `realtime` sends a `presence` frame to the **online friends** of that person only, after a block and both-sides privacy filter; an "offline" is held 8 s and re-checked, so a page reload sends nothing. **Safety net**: the client re-pulls every 60 s while the screen is visible and the tab or app is active, because `$disconnect` can lag after an app is killed. Known limits: an offline can show up to ~3 minutes late after a killed app; the pull is up to ~75 s stale (D-182). The conversation header reads the same list (D-181, amends D-10) |

### FR-4 · Group chat  *(brief item 2)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-4.1 | Deliver to every online member | **M** | All online members receive it |
| FR-4.2 | Group history, paginated | **M** | As FR-3.2 |
| FR-4.3 | New members see only messages from the time they joined | **S** | Enforced by a `joined_at_seq` floor on the membership row. The floor is the **first** join: rejoining does not move it (FR-4.5) |
| FR-4.5 | **A former member reads what was said while they were in; added back, they see everything** *(D-163)* | **S** | After leaving or being removed, the thread stays in the person's list **read-only**: history, gallery and search up to the head at the moment they left (`left_at_seq`), nothing newer, no composer, no unread, no notification, no member list. Added back, they see their earlier messages **and the gap**; the gap is not counted unread. Deleting the thread from their own list (FR-2.9) still wins |
| FR-4.4 | **Sender latency independent of group size** | **M** | "Sent" is acknowledged after the write, before fan-out (D-07). Ack time for a 2-person and a 50-person conversation differ by < 20 ms |

### FR-5 · Message content types  *(brief item 2)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-5.1 | `text` — plain text, **including emoji** | **M** | Send 👨‍👩‍👧‍👦 and 😀; they render correctly after a reload *(PostgreSQL is UTF-8 natively — the MySQL `utf8mb4` trap no longer exists)* |
| FR-5.2 | `image` | **M** | Upload ≤ 10 MB; thumbnail appears in the chat pane |
| FR-5.3 | `video` | **M** | Upload **≤ 25 MB, `.mp4` (H.264) only**; plays in the browser, **including seeking after 5 minutes of viewing** (D-50, D-51) |
| FR-5.4 | `document` | **M** | Upload ≤ 25 MB, downloadable under its original filename |
| FR-5.5 | `emotion` — **reactions** on a message | **M** | Across a block a reaction is refused 403 `BLOCKED` (D-159). Tap ❤️; everyone in the conversation sees it; tapping again changes or removes it. The **code** is stored (`heart`), never the character |
| FR-5.6 | Retract / delete your own message | **S** | Disappears for everyone, leaving a "retracted" marker; soft delete only |
| FR-5.7 | Reply to a specific message | **C** | Reply on a message; the composer shows a quote bar (✕ or Esc cancels); the sent message shows the original's sender and a short preview, "retracted" or a media label; clicking it jumps to the original, loading older history if needed. The original must be in the same conversation and sent after the replier joined |
| FR-5.8 | **Video poster frame** | **S** | Generated client-side with `<canvas>` before upload and stored as a separate image (D-52) |
| FR-5.9 | **Uploads are validated server-side** | **M** | The server calls `HeadObject` and checks the key prefix belongs to the caller before storing it (D-53) |
| FR-5.10 | Forward a message to another conversation | **C** | Caller must be in both; the copy is a new message from the caller, marked "Forwarded", that keeps the original's id for provenance. A retracted, system or pre-join message cannot be forwarded; the target's block and banned-term rules still apply (D-144) |
| FR-5.11 | Pin a message at the top of a conversation | **C** | One pin per conversation, shown as a bar above the thread; any current member may pin or unpin, and each change is a visible system line. The bar disappears when the pinned message is retracted (D-144) |
| FR-5.12 | Edit a message you sent | **C** | The sender, and only for a `text` message, can change its text for 15 minutes after sending (configurable); the message keeps its `seq` and shows "(edited)"; every open client updates live and an offline one on its next `/sync` (FR-9.3); a reply's quote and the pin bar show the new text, a forwarded copy keeps what was forwarded; the edit is not counted as a new message (FR-6.3). Saving identical text is a no-op; a retracted message cannot be edited (D-149) |
| FR-5.13 | @mention members in a group | **C** | Typing `@` in a group composer opens a keyboard-accessible member picker; the message stores who was mentioned (group `text` only, current members other than the sender, at most 20) and the bubble highlights each name; an edit replaces the mentions (D-149) |
| FR-5.14 | **Voice message** (`audio`) | **S** | Tap the microphone in the composer, speak, tap send; hold-to-record with slide-left to cancel and swipe-up to lock is an optional touch shortcut, and every gesture has a visible button. **Limits: at most 5 minutes (`durationMs` 1..300 000, checked by the server; a warning 10 s before the end, then the recorder stops into a draft and never sends by itself), at most 10 MB, content type `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/aac` or `audio/mpeg`; a take under 1 s is discarded.** Recording shows time and live level bars with trash, pause/resume and send; a pause or a stop opens a draft you can play before sending; a failed upload keeps the recording and offers Retry. The message stores its length and a 40..64-value waveform (`peaks`, integers 0..255) taken at record time, so the bubble draws before any audio is fetched. The bubble plays with a waveform seek bar, speed 1x/1.5x/2x, one player at a time, an unplayed dot on received messages and, from a play the person started, continues into the next unplayed voice message from the same sender. Upload, key ownership (`HeadObject`) and signed viewing URLs are those of FR-5.9 / D-50 / D-53, including a former member's read-only cut-off (D-163); retracting hides the audio like any media; a forward copies it; a reply quote and the list preview say "Voice message" with the length. No transcription, so moderation scans nothing for it; it counts as its own kind in statistics (FR-6.3). Recording is blocked during a call (the call owns the microphone). Needs a microphone permission on the device (D-168) |
| FR-5.15 | **Shared media gallery per conversation: Photos/Videos, Files, Links** *(D-170)* | **C** | A panel of the conversation's attachments and links, newest first, paged by a keyset cursor (`GET /conversations/:id/media?kind=image\|video\|document\|link&before=&limit=`). **Links** are live text messages whose body contains an `http(s)` URL, found at query time; the client lists each URL. Member only; nothing from before the caller's `joinedAtSeq` floor (FR-4.3) and, for a former member, nothing after `left_at_seq` (FR-4.5); retracted messages are excluded (FR-5.6). Web: tabs in the conversation info; macOS: a Shared panel from the thread header |
| FR-5.16 | **Link preview** | **C** | A `text` message containing an `http(s)` URL shows a card under the bubble: the site, a title and a short description, and the whole card opens the link. **The card has no image (D-178):** the client never loads a third-party picture, and the server neither fetches nor stores one. The client asks **lazily when it renders** the message, for the first link only, once per URL per session (`POST /api/v1/link-preview`, signed-in callers); the server answers from a cache by URL hash in chat's database (24 h; a page with no card is remembered for 1 h) or fetches. **The fetch is SSRF-safe (D-180):** `http`/`https` only, ports 80/443, no credentials in the URL; the name is resolved once, **every** address must be public (loopback, private, link-local and the metadata addresses, IPv4-mapped IPv6, NAT64, 6to4 and Teredo are refused) and the connection goes to **that address**, never to the name again; a redirect is followed at most 3 times and re-checked like a first request; at most 512 KB read, 3 s in all, `text/html` or `application/xhtml+xml` only, no compression accepted. Title, description and site name come from Open Graph / Twitter / `<title>` tags, are decoded to plain text, stripped of markup and control and bidirectional characters and cut to 200 / 300 / 80 characters. Every failure (blocked, unreachable, slow, large, not HTML, nothing to show) answers `{ preview: null }`, so the endpoint cannot be used to probe the network; a malformed or non-http(s) URL is 400. Limits: per user `chat.linkPreview` 60 a minute, counted only when a fetch happens (a cache hit is free); API Gateway throttles the route as a whole. Runs in the existing chat Lambda: no new always-on resource, no VPC or NAT (D-178, D-180) |
| FR-5.17 | **Poll** (`poll`) | **C** | In a group or a direct conversation, send a poll: a **question** (the message body, 1..300 characters), **2 to 10 options** (distinct, up to 100 characters), **single or multiple choice**, **anonymous or not**, and an optional **close time** (in the future, at most 30 days away). The creator may also **close it by hand**; nobody else can, a group owner included. A vote is the voter's **whole choice** (`PUT …/poll/votes { optionIds }`): casting, changing and withdrawing (`[]`) are one idempotent request, and a single-choice poll refuses two options. **Single choice is enforced in the vote use case, not by the database (D-105)**; the votes table's key is `(poll, voter, option)`, and a change is a soft delete plus an upsert under the poll's row lock, so two devices of one voter cannot leave two votes. Votes are refused after the close time or a manual close (409), on a retracted poll, across a block in a direct conversation (D-120), by a non-member or former member, and on a poll sent before the voter joined (FR-2.3). A non-anonymous poll shows who voted for what; an **anonymous** one never sends a voter list, not even to the creator, and the realtime frame carries counts and the reader's own choice only. Every open screen updates live from a `poll` socket frame with the whole tally (`PollChanged`, like a reaction, FR-5.5), an offline one on its next `/sync` (a vote and a close bump `changed_seq`, FR-9.3). A retracted poll loses its question and options like any message (FR-5.6, FR-7.2); a poll is not edited and not forwarded. The conversation list and a reply quote show the question. It counts as its own kind in statistics (`poll_count`, FR-6.3). Limit: per user `chat.vote` 120 a minute (D-179) |

> **Note on `emotion`:** the brief lists it alongside `image`/`video`/`document`, i.e. as a
> *type* → read as **reactions**. Emoji inside text is covered separately by FR-5.1. The
> two paths have opposite technical requirements. Confirm with the lecturer — §9.

### FR-6 · User activity statistics  *(brief item 3)*

Served from pre-aggregated tables in the `analytics` schema, never by aggregating over
`chat.messages` live. This is the system's CQRS slice (D-46).

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-6.1 | Messages sent per day, per user | **M** | A chart over the last 30 days |
| FR-6.2 | Daily active users (DAU) | **M** | Counts users with at least one activity that day |
| FR-6.3 | Distribution by content type | **M** | Share of text / image / video / document / audio / poll / reaction |
| FR-6.4 | Most active groups | **S** | Ranked by message count |
| FR-6.5 | Reaction counts by type | **S** | Per `like`/`heart`/`haha`/… |
| FR-6.6 | New registrations per day | **S** | Computed by the daily rollup from `profiles.created_at` — no event needed |
| FR-6.7 | **Figures survive a replayed event** | **M** | Replaying the same event does not change any total (D-56) |

### FR-7 · Content moderation

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-7.1 | Scan text content after sending | **S** | A message containing a banned term is flagged |
| FR-7.2 | Retract violating messages and notify the sender | **S** | The message disappears for recipients via `MessageRetracted`; the sender is told why |
| FR-7.3 | **An admin reviews what moderation retracted** *(D-152)* | **C** | Admin Moderation page → *Approve* (the removal was right; the message stays retracted) or *Reject* with a reason. Only the reason *Removed by mistake* also **restores** the message: its `retracted_*` columns are cleared, it keeps its `seq` and reappears for every member (live clients on their next load, an offline one through `/sync`, FR-9.3). The other reasons are recorded and the message stays retracted. A decision can be changed or withdrawn, which reverses a restore. Admin only; every decision is kept in `chat.moderation_reviews` (who, what, when, why), and the log shows the reviewer's verdict on each entry |
| FR-7.4 | **An admin edits the banned-term list** *(D-187)* | **C** | Admin Banned terms page → add, rename, delete (after a confirmation) and search. A message, an edit or a forward containing an active term as whole words (case ignored; accents ignored for a phrase of two or more words; `dm` also catches `đm`; `scam` does not catch `scammer`, `đồ khốn` does not catch `do không`) is refused with `403` quoting the term and is never stored. 2 to 50 characters, at most 500, a duplicate is `409`. The built-in terms are listed locked and always enforced. Takes effect within about a minute; if the list cannot be read, sending is not blocked |

> **Detect-and-retract** is a conscious choice — reasoning in [`course/MAPPING.md`](./course/MAPPING.md) §7 Q4.

### FR-8 · Notifications

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-8.1 | In-app notification of new messages | **M** | An unread badge on the conversation, **accurate immediately** (written in the same transaction as the message, D-41) |
| FR-8.2 | Notify when someone reacts to your message | **S** | Several reactions close together coalesce into one |
| FR-8.3 | Email for offline recipients | **C** | — |
| FR-8.4 | A mention notifies, and marks the conversation | **C** | A member named in a message gets a `mention` notification instead of the ordinary one, and their conversation list shows an '@' badge beside the unread count until they read it — also when the conversation is muted (D-149) |

| FR-8.5 | **The Android app is notified of a new message while it is closed** *(D-189)* | **C** | A member who is not the sender, has not muted the conversation, has no block with the sender and has **no open connection** gets a phone notification on each of their registered Android devices (up to 10): the sender's name, the message's first 100 characters (`Photo`, `Voice message` or `Poll: …` for non-text), one notification per conversation. Tapping it opens that conversation. Nothing is shown while the app is open. Settings → Push notifications switches it, says when Android has blocked it and where to change that; the person is asked for permission once. Signing out stops it on that phone. Free: Firebase Cloud Messaging. Until the Firebase project is configured nothing is sent and nothing fails |
| FR-8.6 | **A browser or the iPhone Home Screen app is notified of a new message while it is closed** *(D-191)* | **C** | The same rules as FR-8.5 (not the sender, not muted, no block, no open connection), delivered by Web Push to each registered browser subscription (counted with Android devices in the cap of 10): sender's name, the first 100 characters, one notification per conversation; tapping it opens that conversation. Settings → Push notifications (under the tab-level notifications row) switches it; the browser's permission is asked only when the person taps the switch; on an iPhone it is offered only from the Home Screen app (a Safari tab is told to add it first); a denied or unsupported browser gets words, not a dead switch. No notification when a window of the app is visible. Signing out removes the subscription. Free: Web Push needs no account. Until the key pair is stored nothing is sent and nothing fails. A dismissible "Enable notifications?" banner (Turn on / Not now, D-192) offers the same switch while the permission is undecided; "Not now" returns after 7 days |
| FR-8.7 | **Choose which phone notifications you get: messages, @mentions, friend requests and groups, reactions; optionally hide the message text** *(D-193)* | **C** | Beyond a new message (FR-8.5, FR-8.6), a person with no open connection is notified when **someone @mentions them** (also in a group they muted; a muted 1:1 chat stays silent), when they **receive a friend request**, when they are **added to a group**, and, if they turn it on, when someone **reacts to their message** (off by default). Settings → Notification types has a switch for each of messages, mentions, friend requests and groups, and reactions, plus *Hide message content* (the body reads "New message"); each saves on the tap, on the server, so it holds for the Android app and every browser, and is never sent to the person who did the thing, someone with a block, or (reactions) a muted chat. Repeats replace the notification instead of stacking (per conversation, per message, per friend request, per group). Every notification is visible. In the Android app each type has its own channel (messages, mentions, friends and groups, reactions, calls) and a row opens Android's own settings for it. Defaults: messages, mentions, friends and groups on; reactions off; content shown |

### FR-9 · Multi-device and offline catch-up  *(new)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-9.1 | Signed in on several devices at once | **M** | A message is delivered to every open connection of every recipient |
| FR-9.2 | Read state shared across devices | **S** | Reading on the phone clears the badge on the desktop |
| FR-9.3 | **Delta sync after being offline** | **M** | `GET /v1/sync?since=<seq>` returns everything changed since, without refetching history (D-19) |

### FR-10 · AI features and guardrails  *(new)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-10.1 | AI spend guardrails & fail-closed kill switches | **M** | Atomic quota reservation, per-user daily cap ($0.05), system daily budget ($2.00) returning 429 RATE_LIMITED with `retryAfterSec` and `resetAt`. SSM kill switches disable features within 30s without redeployment (D-142). |
| FR-10.2 | Translate message on demand | **S** | A user can translate a single text message in their conversation to `vi` or `en`. Rejects non-members and pre-join messages with 403; short-circuits identical target language; caches translation for 24 hours (D-143). |
| FR-10.3 | Summarize conversation on demand | **S** | A user can request an AI summary of unread messages or up to 200 messages in their conversation. Rejects pre-join messages with 403; filters out retracted/deleted/attachment messages; anonymizes speakers to `Speaker N`; caches summary for 24 hours (D-143). |
| FR-10.4 | Ask `@ottAI` assistant in conversation | **S** | A member can mention `@ottAI <question>` in a message and request a contextual AI reply using up to 20 preceding live text messages (`seq > joined_at_seq`). Preserves `< 200 ms` send latency (FR-4.4), anonymizes speakers to `Speaker N`, isolates `<chat_transcript>` and `<user_question>`, caches replies for 24 hours, and purges output on message retraction (D-156). |


### FR-11 · Rate limiting and abuse controls  *(new)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-11.1 | **Per-user rate limit** on the actions that cost something or reach another person: sending (and forwarding) a message, reacting, creating a group, sending a friend request, searching users and messages | **M** | The N+1th action inside a window is refused with **429**, a `Retry-After` header and `{ error: { code: "RATE_LIMITED", detail: { retryAfterSec } } }`; nothing is stored for it; the next window is allowed. Counted per user in the owning service's own Postgres; limits are configuration (`terraform/config/limits`), not code (D-148) |
| FR-11.2 | **A message is never lost to a limit** | **M** | On 429 the web client keeps the message in the thread as "Retrying…", shows "Too many requests, slow down" (en and vi), and resends the same `clientMsgId` after the wait, in order; after 5 tries it becomes an ordinary failed send with tap-to-retry (D-148) |
| FR-11.3 | **Edge throttling** on every route, tighter on send message, create group, friend request and the avatar/media upload-URL routes | **S** | API Gateway stage `default_route_settings` and per-route `route_settings` answer 429 before any Lambda runs; values come from `terraform/config/limits` (D-148) |
| FR-11.4 | **Per-connection frame guard** on the chat WebSocket | **C** | A connection sending more than 30 frames in 10 s has the excess dropped silently; typing and heartbeat frames from a normal client are never affected (D-148) |

### FR-14 · One-to-one voice and video calls  *(new)*

| Id | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FR-14.1 | **Place and answer a 1-1 voice or video call** between two people in a direct conversation (no phone numbers: a call is to someone you already talk to) | **S** | The direct conversation's header has a voice and a video button; the other person's open tabs ring with Accept and Decline; on Accept the media flows peer to peer (WebRTC). Busy (already in a call), declined, no answer after 45 s and "not available" (no open socket) each end the call with a message in both languages. A person with two tabs open gets one call: the first to answer wins and the other tab stops ringing; a second call to a person already in one is answered "busy". Closing the tab hangs up (D-153) |
| FR-14.2 | **The call log is a message** | **S** | When a call ends the thread gains one system message — "Voice call, 3:12", "Video call, 1:02:03", "Missed call", "Call declined" — written **once**, by the caller's client, idempotent on the call id; it takes a `seq` like any message and reaches both people through history, `/sync` and the socket (D-121, D-153) |
| FR-14.3 | **Connectivity**: public STUN by default, TURN optional with short-lived credentials | **S** | `GET /v1/calls/ice-servers` always returns STUN; when TURN is configured (Cloudflare Realtime key, or a static server) it also returns a relay credential minted per request and never stored in the page; unconfigured or failing, it returns STUN only and the call still starts. Recurring cost stays $0 under NFR-16 (D-153) |
| FR-14.4 | **Signalling is relayed, checked and never stored** | **M** | Offer, answer, candidate, ringing, accept, decline, busy, cancel and hang-up travel as `call` frames over the chat WebSocket. The server relays only between the two members of a **direct** conversation, takes the sender from the authenticated connection, refuses a blocked pair (the caller is told "unavailable"), rate-limits (`chat.callFrame`, `chat.callInvite`; D-148) and writes no SDP or candidate anywhere |
| FR-14.5 | **A call screen that can be used** | **S** | Remote and local video, mute, camera on/off, hang up, a timer, a connection state ("Connecting…", "Reconnecting…"), a refused or missing microphone and a missing camera each explained (a missing camera continues as voice); a modal incoming-call dialog with focus trapped, a ringtone that falls back to a visible ring when the browser blocks sound, `aria-live` status; phone layout, dark mode, Vietnamese and English |
| FR-14.6 | **Ringing a closed app** | **W** | **Deferred (E20).** v1 needs both people to have the app open. A closed app needs a push channel (FCM high-priority data message on Android, VoIP push/CallKit on iOS), which is the mobile push work of feature-gaps §6 and a new trust boundary |

---

## 3. Non-functional requirements

| Id | Category | Requirement | How it is measured |
|---|---|---|---|
| NFR-1 | **Performance** | A message reaches an online recipient in **< 200 ms** (p50, warm) | Measured send → client receipt |
| NFR-2 | | A page of 50 history messages loads in **< 500 ms** | — |
| NFR-3 | **Capacity** | **≥ 200 concurrent connections** for the demo | Load test |
| NFR-4 | **Correctness** | Messages in a conversation are **always in order**, even when delivery is not | Sorted by server-assigned `seq` |
| NFR-5 | | Event processing is **idempotent** per consumer | Replay an event; figures do not change. Key is `(event_id, handler)` |
| NFR-6 | **Security** | Every API requires a valid JWT except register and sign-in | — |
| NFR-7 | | All traffic over **TLS**; the database connection uses `sslmode=require` | — |
| NFR-8 | | **Media URLs: upload links expire in 5 minutes; viewing links are CloudFront-signed and valid 1–2 hours.** The bucket is never public | A 20-minute video can be seeked at minute 18 without a 403 |
| NFR-9 | | One IAM role per function, least privilege; one Postgres role per schema | — |
| NFR-10 | **Data** | **Soft delete** — no record is ever hard-deleted | Every table has `deleted_at`, and every query filters it |
| NFR-11 | | Full Unicode including ZWJ emoji sequences | Native in PostgreSQL |
| NFR-12 | **Deployment** | Each function **deploys independently** | Deploy one; the others do not restart |
| NFR-13 | | **Weekly releases to the cloud** *(brief item 5)* | GitHub Actions history |
| NFR-14 | **Observability** | **Structured JSON** logs carrying a `traceId` end to end; X-Ray enabled | One request traceable across services |
| NFR-15 | | An event failing 5 times (the queue's `maxReceiveCount`) lands in a **DLQ with an alarm**, and can be redriven | `redrive_allow_policy` present on every DLQ; alarm fires within 5 minutes |
| NFR-16 | **Cost** | **$0/month** of recurring infrastructure; a domain is the only committed spend | See [`architecture.md`](./architecture.md) §4 |
| NFR-17 | **Compatibility** | **Every path is versioned `/v1/`** and breaking changes are blocked in CI | `oasdiff` fails the PR. Required because packaged apps cannot be force-updated |
| NFR-18 | | The API is reachable from **web and from packaged apps** | CORS allows `tauri://localhost`, `capacitor://localhost` and the web origin |
| NFR-19 | **Testability** | Use-case logic runs with **no AWS dependency**; a post-deploy smoke test runs on every release | Unit tests pass offline; the smoke test sends and reads back a real message |
| NFR-20 | **Contract** | **OpenAPI is the single source of truth**; client and server types are generated, never hand-written | Generated files are not edited; CI regenerates and diffs |
| NFR-21 | **Cost / abuse** | **Abuse is bounded without a recurring cost**: two rate-limit layers (API Gateway throttling and a per-user counter in the service's own Postgres), no WAF, no new always-on resource | `terraform plan` shows only stage settings, routes and function environment; the counter table is pruned by the next window's first write (D-148, D-45) |

---

## 4. Constraints

| Id | Constraint | Source |
|---|---|---|
| C-1 | Report due **week 11**, graded **week 12** | Brief |
| C-2 | **3–4 members**, leader + task-allocation table | Brief |
| C-3 | All five stages requirement → design → code → test → deploy | Brief |
| C-4 | **Weekly releases** to the cloud | Brief |
| C-5 | The report must present **solutions taught in the course** | Brief |
| C-6 | *Suggested* technology `Java spring boot, mysql, no sql, nodejs, aspx…`; **Java confirmed not mandatory**. We use **`nodejs` — which is on the list** — plus PostgreSQL and Supabase, the latter two with prepared justifications | Brief + course/MAPPING.md §7 |
| C-7 | Frontend: **web first**, packaged desktop/Android from the same codebase | Team decision (D-21) |
| C-8 | Budget **$0 recurring** → no VPC, NAT, ALB, RDS, WAF or provisioned concurrency | Team decision (D-03, D-42) |
| C-9 | One shared AWS account **and** one Supabase project for the whole team | Practical |
| C-10 | **Clients never query Supabase directly**, except the Supabase Auth login call | Team decision (D-37) — this is what keeps the service layer meaningful |

---

## 5. Traceability matrix — brief → requirements

| Brief requires | Corresponding requirements |
|---|---|
| Account management | FR-1.1 … FR-1.17 |
| Group list management | FR-2.1 … FR-2.7, FR-2.12 |
| 1-to-1 chat | FR-3.1 … FR-3.8 |
| Group chat | FR-4.1 … FR-4.4 |
| Content type `text` | FR-5.1 |
| Content type `image` | FR-5.2 |
| Content type `video` | FR-5.3, FR-5.8 |
| Content type `document` | FR-5.4 |
| Content type `emotion` | FR-5.5 *(reactions)* + FR-5.1 *(emoji in text)* |
| User activity statistics | FR-6.1 … FR-6.7 |
| requirement → design → code → test → deploy | This document · architecture.md · NFR-12/13/19 |
| Weekly releases | NFR-13 · roadmap.md §1 |
| Abuse controls *(added by the team)* | FR-11.1 … FR-11.4 · NFR-21 |
| Solutions taught in the course | course/MAPPING.md |

---

## 6. Primary use case — UC-01 Send a message

The only flow whose latency a user perceives, and the axis of every architectural decision.

**Primary actor:** A2 · **Preconditions:** signed in, WebSocket open, member of the conversation
**Postconditions:** the message is durably stored and every online recipient has seen it

**Main flow**
1. A2 types the content and presses Send
2. The client generates `client_msg_id`, **displays the message immediately as ⏳ sending**, and sends it over the WebSocket
3. The system validates the JWT and checks A2's membership **against the chat service's own table**
4. The system **stores the message and assigns `seq`**, and updates the conversation summary in the same transaction
5. The system **acknowledges to the sender → ✓ sent**
6. The system pushes the message to every open connection of every member
7. The system publishes `MessageSent`

**Alternate flows**
- 2a. Send is retried after a lost ack → the same `client_msg_id` → the server returns the existing `seq`, no duplicate *(FR-3.8)*
- 3a. Token expired → 401; the client refreshes and retries *(FR-1.8)*
- 3b. A2 is not a member → 403; nothing is stored
- 6a. A recipient is offline → skipped; the message was stored at step 4 and arrives on next sign-in *(FR-3.6)* or via delta sync *(FR-9.3)*
- 6b. A connection is already dead → `PostToConnection` returns 410 Gone → the stale row is deleted

**Related requirements:** FR-3.1, FR-3.3, FR-3.8, FR-4.1, FR-4.4, NFR-1, NFR-4

---

## 7. Remaining use cases

| Id | Use case | Actor | Requirements |
|---|---|---|---|
| UC-02 | Register an account (*Create a new account*, inside the password screen) | A1 | FR-1.1 |
| UC-03 | Sign in (Google, ending with an emailed code; or email and password) | A1 | FR-1.2, FR-1.8 |
| UC-04 | Find and add a contact | A2 | FR-1.5, FR-1.6, FR-1.14, FR-1.15, FR-1.17 |
| UC-05 | Create a group and add members | A2 → A3 | FR-2.1, FR-2.3, FR-2.12 |
| UC-06 | View conversation history | A2 | FR-3.2, FR-4.2 |
| UC-07 | Send an image / video / document | A2 | FR-5.2 … FR-5.4, FR-5.8, FR-5.9 |
| UC-08 | React to a message | A2 | FR-5.5 |
| UC-09 | Retract a message | A2 | FR-5.6 |
| UC-16 | Edit a message you sent | A2 | FR-5.12 |
| UC-17 | Mention a member of a group | A2 | FR-5.13, FR-8.4 |
| UC-18 | Manage admins: grant, edit roles, remove; read the role audit (superadmin) | A4 | FR-1.13 |
| UC-10 | Leave a group / remove a member | A2, A3 | FR-2.4, FR-2.5 |
| UC-11 | View activity reports | A4 | FR-6.1 … FR-6.6 |
| UC-12 | Moderate and retract a violating message | A5 (A4 reviews it) | FR-7.1, FR-7.2, FR-7.3, FR-7.4 |
| UC-13 | **Catch up after being offline on a second device** | A2 | FR-9.1 … FR-9.3 |
| UC-14 | Translate a message on demand | A2 | FR-10.2 |
| UC-15 | Summarize conversation messages on demand | A2 | FR-10.3 |
| UC-16 | Delete an account (own, or an admin's) | A2, A4 | FR-1.10 … FR-1.12, FR-2.5 |
| UC-19 | Ask `@ottAI` assistant in a conversation | A2 | FR-10.4 |

---

## 8. Glossary

| Term | Meaning in this system |
|---|---|
| **Conversation** | A messaging channel, 1-to-1 or group. Owned by the chat service |
| **Message** | A unit of user-sent content, immutable once sent |
| **`seq`** | A globally monotonic sequence number assigned by the server at INSERT. The **sole** authority on display order, and the cursor for pagination and delta sync |
| **`client_msg_id`** | A UUID generated by the client before sending; the idempotency key for retries |
| **Reaction** | An emotion attached to a message. One per user per message; tapping again replaces it. Stored as a code, never a character |
| **Retract** | Hide a message from everyone while keeping a trace. Never a hard delete |
| **Presence** | Online/offline, derived from `lastHeartbeat` within 2 minutes. Pull-based |
| **Connection** | One open WebSocket session. A user may hold several, across several devices |
| **Event** | An asynchronous message on SNS that several parties care about and that must be durable. There are exactly three |
| **Authentication** | Proving who you are — delegated to Supabase Auth |
| **Authorisation** | Deciding what you may do — built by the team, in every service |

---

## 9. Open points — confirm with the lecturer

| # | Question | Impact | Current assumption |
|---|---|---|---|
| 1 | Which **patterns** does the course teach? | decides the report's vocabulary *(C-5)* | Standard architecture vocabulary — course/MAPPING.md |
| 2 | Does **`emotion`** mean reactions, or emoji within content? | decides whether FR-5.5 is a Must | **Do both** (FR-5.1 + FR-5.5) — safe and cheap |
| 3 | How deep does **"activity statistics"** go? | decides whether FR-6 is light or substantial | FR-6.1–6.3 Must, 6.4–6.6 Should |
| 4 | Is technology outside the suggested list acceptable? | PostgreSQL and Supabase sit outside it; the runtime (`nodejs`) does not | Treat C-6 as a suggestion; course/MAPPING.md §7 Q6 has the justification |

**Closed:** Java is not mandatory *(confirmed 2026-09-21)*.

When any of these is answered, record it here **and** in [`roadmap.md`](./roadmap.md) §2, then bump §10.

---

## 10. Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-09-20 | First draft from the brief |
| 1.1 | 2026-09-21 | C-6 updated: backend runtime is TypeScript/Node, which is on the brief's own list (decisions.md D-68) |
| **1.0** | **2026-09-21** | Rewritten after the architecture review. FR-1 split into authentication (Supabase) vs authorisation (team) and FR-1.8/1.9 added · FR-2 ownership moved to chat · FR-3.7 message status and FR-3.8 `client_msg_id` added · FR-4.4 added · FR-5.3 capped at 25 MB mp4, FR-5.8/5.9 added · FR-6.6 no longer event-driven, FR-6.7 added · FR-8.1 now synchronous · **FR-9 multi-device and delta sync added** · NFR-8 rewritten for range requests · NFR-11 now native · NFR-17…20 added · C-6/C-7/C-8/C-10 rewritten · §1.3 exclusions updated, "one active session" removed · UC-13 added |
| **1.3** | **2026-11-18** | Added FR-5.12 (edit a message you sent), FR-5.13 (@mention members of a group), FR-8.4 (a mention notifies and marks the conversation); UC-16, UC-17 under D-149 |
| **1.2** | **2026-11-10** | Added FR-10 (FR-10.1 AI guardrails, FR-10.2 On-demand message translation, FR-10.3 On-demand conversation summary; UC-14, UC-15) under D-142/D-143 |
| **1.3** | **2026-11-18** | Added FR-11 (rate limiting and abuse controls, FR-11.1 … FR-11.4) and NFR-21 under D-148; E06 (#66) |
| **1.5** | **2026-11-18** | Added FR-7.3 (an admin reviews what moderation retracted: approve, or reject — and restore when the message was fine) under D-152; UC-12 gains FR-7.3 |
| **1.4** | **2026-11-18** | Added FR-1.10 (delete my own account), FR-1.11 (an admin deletes an account) and FR-1.12 (deletion is a saga across services); UC-16; FR-2.5 gains the rule for a group whose owner deletes their account (D-147). Implements E14 (#74) |
| **1.5** | **2026-11-18** | Added FR-14 (1-1 voice and video calls, FR-14.1 … FR-14.6; FR-14.6 deferred as E20); §1.3 now excludes group calls, screen sharing and ringing a closed app instead of all calls (D-153) |
| **1.6** | **2026-11-18** | Added FR-1.13 (an admin grants and revokes admin access; the admin app signs in like the web) under D-154, amending D-125's "admins are written by hand only"; UC-18 |
| **1.7** | **2026-11-19** | FR-1.2: the sign-in has two choices (Google, email and password) and Google always ends with an emailed code; FR-1.1: registration is a button inside the password screen; FR-1.13: the admin app cannot register. D-155, partly superseding D-146's email-first landing; UC-02, UC-03 reworded |
| **1.9** | **2026-11-19** | Added FR-2.10 (direct conversations are for friends only) and, for FR-3.4, FR-3.5, FR-3.7 and FR-5.5, that a block cuts presence, typing, read receipts and reactions, under D-159 (amending D-120); BUG-001, BUG-012 |
| **1.8** | **2026-11-18** | Added FR-10.4 and UC-19 (`@ottAI` contextual assistant mention in conversations) under D-156 |
| **1.9** | **2026-11-19** | Added FR-2.10 (delete a conversation from my own list) under D-158; closes BUG-010, which was a feature gap, not a defect |
| **1.10** | **2026-11-19** | Added FR-1.14 (a Zalo-like friends area: a menu of Friends, Friend requests and Blocked; a filterable, sortable friends list with a row menu) and FR-1.15 (people you may know, from mutual friends only) under D-160; UC-04 gains both. No presence anywhere on these screens |
| **1.11** | **2026-11-19** | FR-1.13: roles (admin, superadmin); only a superadmin adds, edits and removes admins, and a superadmin can never be revoked, locked or deleted; UC-18 reworded. D-161, superseding D-154's grant/revoke rules |
| **1.12** | **2026-11-19** | FR-4.5: a former group member reads, read-only, up to the moment they left, and sees the gap when added back; FR-2.3, FR-2.4, FR-4.3 cross-reference it. D-163, BUG-015 |
| **1.13** | **2026-11-19** | FR-3.7: the status under your newest message is Sent, Delivered, Seen, for a direct conversation and a group alike, from a real device acknowledgement; the group's per-person breakdown is names without times. D-166 |
| **1.22** | **2026-11-21** | Added FR-8.7 (which phone notifications you get: @mentions, friend requests, being added to a group, reactions off by default; per-type switches and a hide-content option stored on the server; one Android channel per type) under D-193 |
| **1.21** | **2026-11-21** | Added FR-8.6 (a browser or the iPhone Home Screen app is notified of a new message while it is closed, through Web Push: same rules as FR-8.5; the permission is asked only on the Settings tap; iPhone only from the Home Screen) under D-191 |
| **1.20** | **2026-11-21** | Added FR-8.5 (the Android app is notified of a new message while it is closed, through Firebase Cloud Messaging: not the sender, not muted, no block, no open connection; tap opens the conversation; a Settings switch) under D-189 |
| **1.19** | **2026-11-20** | Added FR-3.10 (friends online: an *Online (N)* section on the Friends screen, pulled once, pushed on a person's first connection and last disconnection to their online friends only, re-pulled every 60 s as a safety net); FR-3.4 note updated, under D-181 (amends D-10) and D-182 |
| **1.18** | **2026-11-20** | Added FR-5.16 (link preview: lazy on render, SSRF-safe server fetch, no image) under D-178 and D-180, and FR-5.17 (poll: single or multiple choice, anonymous option, close time or manual close, live tally) under D-179; FR-6.3 counts `audio` and `poll` |
| **1.17** | **2026-11-20** | Added FR-3.9 (two privacy toggles, read receipts and last seen / online, reciprocal; groups exclude members with receipts off from "Seen by"); FR-3.7 note updated, under D-173 and D-174 |
| **1.17** | **2026-11-20** | Added FR-1.17 (add a friend by my QR code: a rotatable token in an `/add/<token>` link, scan or paste, the ordinary friend request) under D-175, and FR-2.12 (a group invite link: hashed token, 7-day default expiry, optional use limit, idempotent, atomic use count, one 404 for any unusable link) under D-176; join approval deferred, D-177. UC-04 and UC-05 gain them |
| **1.16** | **2026-11-20** | Added FR-2.11 (archive a conversation and mark it unread, per member) under D-171 and FR-5.15 (shared media gallery: the Links tab beside Photos/Videos and Files) under D-170; the macOS client gets both under D-172 |
| **1.15** | **2026-11-20** | Added FR-5.14 (voice message, kind `audio`: 5 minutes, 10 MB, a stored waveform; tap-first recording) under D-168 |
| **1.14** | **2026-11-20** | Added FR-1.16 (a profile cover photo; one crop editor with zoom, Fit/Fill, rotate and live previews for the avatar, a group's photo and the cover) under D-167 |
