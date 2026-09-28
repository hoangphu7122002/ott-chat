# Plan — Release #11: people and groups, the Zalo parts

**Why.** The group admin API has existed since release #3 and passed QA
(G-1…G-4), but no screen uses it: nobody can create a group, add a member or
rename one from the app. Avatars are a pasted URL, you cannot open another
person's profile, contacts are one-way, and a conversation has no "info" panel,
shared-media view or search.

**Decisions.** D-120 friendship and blocks, D-121 system messages, D-122 avatars,
D-123 gallery and search (docs/decisions.md §20–23).

**Two phases**, because `ui/redesign-zalo` (another session) is rewriting every
screen and is about to merge into `main`:

- **Phase A, now:** server-side tickets (B1–B5). They touch no client file,
  so they cannot conflict with the redesign.
- **Phase B, after the redesign merges:** client tickets (C1–C4), built on the
  redesigned screens, plus Q-9/Q-10 (the reaction tap).

---

## 0. Seam (T0, on `main`)

| Piece | Where |
|---|---|
| `SystemEventDto` | `services/chat/contract/api/system-event.ts` |
| gallery + search DTOs, `commonWith` | `services/chat/contract/api/conversation-browse.ts` |
| group avatar upload DTOs + limits | `services/chat/contract/api/avatar.ts` |
| `UserProfileDto`, `FriendshipState`, friend-request and block DTOs, profile-avatar request | `services/identity/contract/api/people.ts` |

`MessageDto` itself is **not** changed in T0: adding `'system'` to
`MessageKindDto` breaks every exhaustive switch in the client, and the client
is mid-redesign. B1 makes that change and lands after the merge.

## 1. Phase A — server tickets

| # | Ticket | Owns | Lands |
|---|---|---|---|
| **B1** | **System messages (D-121).** Every group admin use case (create, add, remove, leave, rename, avatar, transfer) inserts a `kind: 'system'` message with `system: SystemEventDto` in the same transaction. Add `'system'` to `MessageKindDto` + `system?` to `MessageDto`, plus the column (migration `2026092901…`). Analytics, moderation and notification ignore it **explicitly**, with a test each. It doesn't count as unread. Clients can't send `kind: 'system'` (400). | `services/chat` (group use cases, message store, DTO), consumers' translate/handler filters, one migration | **after the UI merge** (contract change reaches the client) |
| **B2** | **People in identity (D-120).** `GET /users/:id` → `UserProfileDto`. The `friend_requests` and `blocks` tables (migration `2026092902…`), with send/accept/decline/cancel, `DELETE /friends/:userId`, and `GET /friend-requests?direction=`. `/contacts` lists friends; existing contacts migrate to pending outgoing requests. Blocking ends the friendship and requests. User search is unchanged by a block, because a block is not announced. Terraform routes: `users/{proxy+}`, `friend-requests`, `friend-requests/{proxy+}`, `friends/{proxy+}`, `blocks`, `blocks/{proxy+}`. | `services/identity`, `terraform/live/dev/services.tf` (identity routes only), one migration | any time |
| **B3** | **Chat side of people.** Enforce blocks: `chat` reads `identity.blocks` via `external-tables.ts` (D-06). Opening a direct conversation, or sending in one, between two users where either has blocked the other → 403 `BLOCKED`. Also `GET /conversations?commonWith=<userId>` (groups both are current members of). | `services/chat` (external tables, direct-conversation + send use cases, list query) | after B2's migration exists |
| **B4** | **Avatars (D-122).** `POST /me/avatar/upload-url` and `PATCH /me { avatarKey }` (identity). `POST /conversations/:id/avatar/upload-url` (owner only) and `PATCH /conversations/:id { avatarKey }` (chat). Presigned POST with a content-type + `AVATAR_MAX_BYTES` condition; `HeadObject` + prefix check before storing the public URL. Terraform: CloudFront `/avatars/*`, unsigned, from the media bucket via OAC, with the bucket policy for that prefix. The **dev-server wires S3 to LocalStack**, so avatars (and release #6 media) can be tested locally. | identity + chat avatar routes/use cases, `terraform/modules/frontend` + media bucket policy, `tools/dev-server` | any time |
| **B5** | **Gallery + search (D-123).** `GET /conversations/:id/media?kind=&before=&limit=` and `GET /conversations/:id/messages/search?q=&before=&limit=`, both under the `joinedAtSeq` floor, member only. Migration `2026092905…`: index `(conversation_id, kind, seq)`, an immutable `unaccent` wrapper, and a GIN full-text index on it. Integration tests against real Postgres, including "tran" → "Trần" and retracted never matching. | `services/chat` (new use cases, store queries in **new files**, routes), one migration | any time |

`services/chat/.../routes.ts` is edited by B1, B3, B4 and B5, one line each.
Add routes at the end of the table; the lead resolves the trivial merges.

## 2. Phase B — client tickets (after the UI merge)

| # | Ticket |
|---|---|
| **C1** | Create a group (name + pick friends). A **conversation info panel**: members with roles; add, remove, rename, leave, transfer owner (each only when allowed, FR-2.3–2.7); render system messages in the thread ("An added Bình"). |
| **C2** | Avatar upload for profile and group: pick, crop to square, resize to 512 px WebP in a `<canvas>`, upload, `PATCH { avatarKey }`. |
| **C3** | Another person's profile (avatar, name, groups in common, Message / Add friend / Accept / Block). Friend-requests screen (incoming and outgoing). Contacts show friends. |
| **C4** | Info panel tabs **Photos/Videos · Files** (gallery) and **search in conversation** with jump-to-message. |
| **Q-9/Q-10** | Reaction tap: a `wanted`/`confirmed` model (`.agent/release-10/Q-9.md`). |

## 3. Done means (checked by evaluators)

1. From the UI only, a user creates a group, adds and removes members,
   renames it, changes its avatar, transfers ownership and leaves. Every other
   member's thread shows each change as a system line, after reload and after
   `/sync`.
2. A friend request only becomes a contact after acceptance. A block makes
   direct sends fail both ways with the same error, and leaves groups working.
3. An avatar uploaded from a file shows for other users in the list, the
   thread and the profile. A non-owner cannot set a group's avatar, and a key
   outside the caller's prefix is refused.
4. The gallery shows only that conversation's media, and never anything
   before the viewer joined. Search is accent-insensitive and never returns a
   retracted or pre-join message.
5. Nothing regresses: `make ci` is green, and `make test-e2e-qa` holds the
   baseline the UI merge establishes.

## 4. Phase B constraints (from the UI team, ott-chat-9a)

These hold for C1–C4. They are what the redesign already decided:

- **One avatar renderer.** `clients/web/src/shared/model/avatar.ts` draws `imageUrl` over initials, and falls back on `onError`. Uploaded avatars feed that field, never a second renderer. Palette tones must clear 4.5:1; the Tailwind `-500` tones fail it.
- **Members.** `MemberPageDto.items` is who is in the group now, and the only thing counted or said "seen by N" about. `formerMembers` (ever a member, not now, removed included) only resolves names. Member management must never blur the two.
- **i18n.** Every string goes through `shared/i18n`: add keys, never reword existing ones. `vi.ts` is typed off `en.ts`, and `no-untranslated-strings.test.ts` catches literals. Plurals use explicit `_one`/`_other` pairs. There is no `Intl.PluralRules`.
- **System lines (C1).**
  - A `kind: 'system'` message is a centred line like the date chip, not a bubble.
  - It takes no side and never starts or continues a run.
  - It never draws a run avatar and never carries a read receipt.
  - The receipt renders under the newest *non-system* message.
  - These exclusions apply before the `isMine`, run and receipt rules, not inside them.
  - `members_added` caps at "A, B and N others", client-side.
  - The list row formats `ConversationDto.lastMessageSystem` with i18n.
- **Layout.** The conversation list is a pane passed as a prop, and there are two panes above `--breakpoint-panes` (768px). The info panel's placement (a third pane, an overlay, or replacing the list) is decided explicitly in C1 and recorded.
- **Landing.** ott-chat-9a merges `ui/redesign-zalo` into `main` after T29; the user approved it in that session. B1 lands after that. Phase B starts from the merged `main`.

## 5. Phase B layout decision (main)

**The conversation info panel is a right-hand drawer**, as in both Zalo and Messenger web:
- At or above `--breakpoint-panes` (768px), it slides over the thread from the right at 360px. The list pane is untouched, so no third pane.
- Below 768px, it is full screen.
- It is always a route, `/c/$id/info`, so it deep-links, survives reload and closes with Back.
- C1 builds the drawer shell with a sections slot. C4 supplies the gallery and search sections, and C2 the group-avatar editor, as components C1 mounts.

**T0b (client seam, before C1–C4).** One ticket adds every new call to the client service layer, with interface + real + mock, so that C1–C4 never edit a shared service interface:
- chat: create group, add/remove member, leave, rename, transfer owner, group avatar upload-url + set, gallery, search, `commonWith`;
- identity: get user, friend requests (list/send/accept/decline/cancel/unfriend), blocks, profile avatar upload-url + set.

It also reserves i18n key prefixes per ticket (`group.*` C1, `avatar.*` C2, `people.*` C3, `browse.*` C4), so the `en.ts`/`vi.ts` merges stay append-only.
