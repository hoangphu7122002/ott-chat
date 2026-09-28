# EVAL — T15, the evaluator pass

Evaluated on branch `ui/redesign-zalo`, worktree `/Users/hoangphu/Downloads/ott-chat-ui`,
against the live stack at `http://localhost:5174` / `:3001` (database
`ott_ui_redesign`), seeded with `./scripts/seed-ui-demo.sh --tidy`.
Screenshots: `/tmp/ui/eval/*.png`. Widths captured: 390, 767, 768, 1440.
No source file was changed.

---

## 1. The verdict

**Yes for the two screenshots the brief names; no for the app around them.**

`/tmp/ui/eval/390-group-thread.png` and `/tmp/ui/eval/1440-direct-thread.png`
would both pass as a real chat app to someone scrolling past. Every single
thing the brief listed as wrong is actually gone: no `#seq` anywhere in the DOM
at any width, no six-emoji row on an un-reacted message, `Seen by` exactly once
per thread, two panes at ≥768 with a titled conversation header, avatars,
sender names above group runs, 24-hour timestamps, sender runs with tight
2px/12px spacing and 18px/4px corner contrast, `Hôm nay` / `Hôm qua` / `26/09`
separators, an unread badge, a two-line preview row, and zero horizontal scroll
at 390 / 767 / 768 / 1440. The 768 boundary is exact. Vietnamese diacritics
clear their line boxes everywhere I looked, a 500-character paragraph and a bare
URL both wrap, and a 33-character name ellipses in both the list row and the
thread header.

It fails as an **app** on four things a person hits inside the first minute,
and three of them are not styling:

1. **The same person is drawn three different ways on one screen.** Chi Lê is
   magenta in the list, purple in the thread header and brown on her own
   messages. Nguyễn Thị Hoàng Phương Thảo Linh is orange `NL` in the list,
   green `NL` in the header and blue `NT` on her messages — a different colour
   *and* different initials, side by side, in one 390px screenshot.
2. **Two of the four tab-bar destinations are broken.** `/profile` says
   *"Could not load your profile."* and Contacts' people search says
   *"Search failed."* — `GET /api/v1/me` and `GET /api/v1/users?q=` both return
   500. This is **not** the redesign's doing (see D2), but it is on screen.
3. **Contacts lists three raw UUIDs** even though the API has been returning
   `displayName` since `f440b75`.
4. **Nothing anywhere starts a conversation.** There is no compose control at
   either width, and `ChatService` has no `createConversation` method at all —
   so a new user whose list is empty sees one grey English sentence on a white
   void and can never leave it.

Fix 1–4 and the honest answer becomes an unqualified yes. The redesign itself
is in good shape; what is left is mostly the seams between the fourteen people
who built it, plus two live backend faults nobody on this board owned.

---

## 2. Defects, ranked by what a person notices first

| # | Defect | Width | Screenshot | Likely file | Sev |
|---|---|---|---|---|---|
| D1 | One person, three avatars — three palettes, two hash functions, two seeds, two initials rules, two shapes | all | `1440-direct-thread.png`, `390-longname-thread.png`, `390-group-thread.png` | `components/ConversationListItem.tsx`, `pages/ConversationPage.tsx`, `components/MessageBubble.tsx` | **high** |
| D2 | `/profile` and Contacts search are dead — `GET /api/v1/me` and `/users?q=` both 500 | all | `390-profile.png`, `390-contacts-search.png` | `services/identity/.../store/schema.ts` + `platform/src/postgres/client.ts` | **high** |
| D3 | Contacts renders `contact.contactId`, a raw UUID, although `displayName` is on the wire | all | `1440-contacts.png` | `modules/contacts/pages/ContactsPage.tsx:157` | **high** |
| D4 | No way to start a conversation; the empty list is a permanent dead end | all | `390-list-empty.png`, `1440-list-empty.png` | `modules/chat/services/chatService*.ts`, `pages/ConversationListPage.tsx` | **high** |
| D5 | The list pane has no header — no title, no search; at 1440 the thread's 60px header band dies at the pane seam and the first row sits at y=4 | all | `390-list.png`, `1440-direct-thread.png` | `pages/ConversationListPage.tsx` | med-high |
| D6 | A thread that fails to load is a blank white pane — identical to an empty one; an empty thread still offers *Load older messages* | all | `1440-thread-error.png`, `390-thread-empty.png` | `pages/ConversationPage.tsx` | med-high |
| D7 | A failed send is a normal blue bubble; *Failed to send* is pale blue metadata, not an error, and `Retry` is a **31×16px** target | 390 | `390-send-failed.png` | `components/MessageBubble.tsx` / `MessageFooter.tsx` | med |
| D8 | Reaction pills are **36×16px** buttons — tapping one removes your reaction, on a phone, under half the 44px floor | 390 | `390-group-thread.png` | `components/MessageFooter.tsx` | med |
| D9 | The read receipt sizes the bubble: *"Seen by Nguyễn Thị Hoàng Phương Thảo Li…"* widens a short message past its own text, then ellipses inside it | all | `390-longname-thread.png`, `1440-longname-thread.png` | `components/ReadIndicator.tsx` | med |
| D10 | Deep-linking `/c/<id>` shows **Direct message** and then swaps to the peer's name under the reader | all | `1440-deeplink-cold.png` → `1440-deeplink-settled.png` | `pages/ConversationPage.tsx` | med |
| D11 | The UI is English except for two Vietnamese strings (`Hôm nay`/`Hôm qua`, `Chọn một cuộc trò chuyện…`). Mixed reads worse than either | all | `1440-list-empty.png` | client-wide | med |
| D12 | Keyboard: **27 Tab presses** from the rail to the composer, because every message contributes an *Add reaction* stop. No `<main>`, no `<h1>` on any chat route, `document.title` is always `ott-chat` | all | `1440-focus-after-16-tabs.png` | `shared/layouts/ShellLayout.tsx`, `pages/ConversationPage.tsx` | med |
| D13 | **Zero `aria-live` regions in a thread.** A message arriving is never announced; the only live region in the module mounts with `TypingIndicator`, which nobody has seen fire | all | — | `pages/ConversationPage.tsx` | med |
| D14 | The reaction picker opens **on top of** the message it belongs to, covering its text and time | 1440 | `1440-reaction-picker.png` | `components/MessageFooter.tsx` | low-med |
| D15 | Reads as tokens applied, not designed: `--color-thread-bg` and `--color-panel-bg` are **both `#ffffff`**, so the two panes differ by one hairline; date separators are bare grey text with no rule or pill; no bubble tail anywhere | all | `1440-direct-thread.png` | `styles/index.css`, `pages/ConversationPage.tsx` | low |
| D16 | Bar-chart labels `document` and `reaction` touch at 390 | 390 | `390-statistics.png` | `modules/analytics/components/BarChart.tsx` | low |

### One line on each fix

- **D1** — one `model/avatar.ts`: one palette, one hash, `senderId` as the seed
  for a person and `conversation.id` only for a group, `initialsOf` as the only
  initials function, and the group square / person circle rule in one place.
- **D2** — `drizzle(sql)` in `platform/src/postgres/client.ts` is created with
  no `casing`, while `identity.profiles` declares `id: uuid()` and
  `email: text()` with no explicit column name. A `db.select()` **star** select
  over that table throws `Cannot read properties of undefined (reading
  'replace')`; `contact-repository.ts` survives only because it selects named
  fields. Either name every column or pass `casing: 'snake_case'` — and add the
  gate, because `schema.test.ts` compares `information_schema` and never runs a
  star select.
- **D3** — render `personName(contact.displayName)` and delete the stale comment
  at `ContactsPage.tsx:40` that says the field does not exist.
- **D4** — add `createConversation` to `ChatService`, a compose control in the
  list header, and a real call to action in the empty state.
- **D5** — give `ConversationListPage` a sticky header above its `scroll-pane`
  (T1's contract already allows exactly this) carrying the title, a search
  field and the D4 control.
- **D6** — branch the thread on `isError` and on `messages.length === 0`, and
  hide *Load older messages* when `nextCursor` is null.
- **D7** — draw a failed bubble on `--color-danger`, put the marker outside the
  bubble, and make `Retry` a `tap-target`.
- **D8** — the pill keeps its 16px visual height inside a 44px hit box.
- **D9** — take the read receipt out of the bubble's width calculation, or
  render it as a small avatar the way Messenger does.
- **D10** — render nothing (a skeleton) rather than a wrong title until the
  conversation resolves; a blank title that fills in beats a title that lies.
- **D11** — pick Vietnamese, since the brief targets Vietnamese students, and
  do it in one pass after every other UI ticket has landed.
- **D12** — a `<main>`, an `<h1>` naming the conversation, a `document.title`
  that follows it, and the *Add reaction* trigger out of the tab order
  (`tabIndex={-1}` plus a keyboard route from the message itself).
- **D13** — `role="log" aria-live="polite"` around the message list, with only
  the newly appended message inside it.
- **D14** — flip the picker above the bubble, with a bottom placement only when
  there is no room.
- **D15** — give `--color-thread-bg` its own value, and give the date separator
  a hairline or a pill so it reads as a divider rather than a stray caption.
- **D16** — shorten or rotate the bar labels at narrow widths.

### The lead's four suspicions — judged

1. **Mobile list has no header — CONFIRMED, and it is worse than stated.**
   Neither width has one. At 1440 the thread's header is 60px tall with a
   hairline and the list pane has nothing at all above its first row (measured:
   `threadHeaderH: 60`, `firstRowTop: 4`), so the top-left corner of the app is
   visibly ragged. → D5.
2. **A person has two avatar colours — CONFIRMED, and it is three.** There are
   *three* independent implementations: `ConversationListItem` (FNV-1a over
   `conversation.id`, 8 Tailwind `bg-*-500`), `ConversationPage`
   (`hash*31` over `conversation.id`, 7 hex), `MessageBubble` (`hash*31` over
   `senderId`, the same 7 hex) — plus two initials functions (`initialsOf` =
   first + last word; `MessageBubble`'s private `initials` = first two words)
   and two shapes for a group (square in the list, circle in the header). You
   are right that `senderId` is the correct seed for a person; a group has no
   sender, so it keeps `conversation.id`. → D1.
3. **Nothing offers to start a conversation — CONFIRMED, and you did not miss
   a button.** There is no compose control, and there is no client method
   either: `grep createConversation clients/web` returns nothing. The server
   route exists (T6 exercises `POST /conversations`); the client never learned
   to call it. → D4.
4. **Deep link shows `Direct message` — CONFIRMED, and the trade no longer
   holds.** Reproduced with the list request delayed 6s: the header reads
   `"Direct message"` and then becomes `"Chi Lê"`. It was defensible when the
   fallback was the only string available; now that a real name always arrives
   a moment later, a title that changes under the reader is strictly worse than
   one that is briefly blank. → D10.

### Things I checked and found NOT to be defects

Recorded so a later task does not "fix" them:

- **Attachments not rendering locally.** Deliberate, documented in `todo/T16.md`.
  Not evaluated.
- **The focus ring looks grey.** It is not. `:focus-visible` resolves to
  `#0068ff`; the rail links carry `.transition-colors`, which transitions
  `outline-color`, so a measurement taken in the first ~150ms catches it
  mid-fade from `currentColor`. After 600ms it is the accent on every control.
- **A two-message thread glued to the bottom with white above it.** T3's
  `mt-auto`. Messenger does the same.
- **Reaction *picker* items are undersized.** They are not — measured 44×44 at
  390 and 36px at 1440, exactly as T4 wrote. Only the *summary pills* are small
  (D8).
- **`Bình Trần — direct from binh 1790537524534-q8p7i5`** in the list is
  base-seed e2e residue that `--tidy`'s whitelist keeps on purpose. Not a
  rendering fault.
- **`Lớp CO5185`'s duplicated long probe messages.** Same — base seed, flagged
  by T8.

---

## 3. What is genuinely good — do not let a later task break it

- **The layout contract holds under every probe.**
  `documentElement.scrollWidth === clientWidth` and the page itself never
  scrolls at 390, 767, 768 and 1440, on the list, a thread, profile, contacts
  and statistics. The 768 boundary is exact: 768 is two panes, 767 is one
  full-bleed thread with the back arrow and no tab bar. T1's `min-h-0` /
  `scroll-pane` discipline is what buys this and it is easy to break by adding
  a `h-full` in the wrong place.
- **The grouping actually reads as grouping.** 2px inside a run against 12px
  between runs, with the 18px→4px corner contrast down the run's inner edge,
  and the avatar drawn once on the last message. `390-group-thread.png` is the
  proof — Bình Trần's three-message run reads as one utterance. This is the
  single most Messenger-like thing on the screen.
- **`#seq` is gone and stays gone.** `body.innerText.match(/#\d+/g)` is `null`
  at every width on every screen. `MessageBubble` and `chat-flow.spec.ts` both
  carry the comment saying why.
- **Reactions are a summary, not a picker.** No emoji on an un-reacted message,
  zero vertical cost for it, real codes with counts where they exist, the
  caller's own washed in `accent-soft`, and six behind a hover-click or a
  400ms long-press. Exactly the brief.
- **`Seen by` lands once, on the newest of your own messages that was read.**
  Counted once per thread in every capture.
- **The conversation row.** 68px, avatar + name + time on line one, `You: ` /
  `Bình Trần: ` + preview on line two, unread pulling the preview to semibold,
  the time to accent and a red badge alongside. It is the row Zalo draws.
- **Vietnamese survives.** `--leading-vn: 1.6` / `--leading-bubble: 1.45` clear
  every diacritic I could find (`ề ặ ỗ ơ ạ ữ`); a 33-character name truncates in
  the list row *and* in the thread header (both carry `ellipsis` on a `min-w-0`
  flex child); a 500-character paragraph and a bare 60-character URL both wrap
  inside the bubble at 390.
- **The composer.** Grows to five lines then scrolls, never covers the newest
  message, 44×44 on both icon buttons, `env(safe-area-inset-bottom)` for the
  home indicator, Enter sends / Shift+Enter newlines with `isComposing` checked
  so a Vietnamese IME candidate does not post.
- **A failed send has a retry at all**, and it survived both a 500 and a real
  offline context. The recovery *exists*; D7 is only about how it looks and how
  big it is.
- **The sign-in screen** (`390-signin.png`) is the most finished screen in the
  app and needs nothing.
- **`scripts/seed-ui-demo.sh` is the reason any of this could be judged.** Three
  conversations, 25 messages over 5 days, 8 reactions on 5 messages, one name
  long enough to force truncation, one unread badge. Re-runnable, byte-identical,
  and it refused every host that was not `127.0.0.1`. Keep it working.

---

## 4. Follow-up tasks, and the order to spawn them

Written into `.uiteam/tasks/todo/`. `T16` (media) was already there and is
untouched.

| order | task | covers | can run in parallel with |
|---|---|---|---|
| 1 | **T18** — `/me` and `/users?q=` answer 500 | D2 | everything (backend only) |
| 1 | **T17** — one person, one avatar | D1 | T18, T19, T20 |
| 1 | **T20** — the list pane's missing head | D4, D5 | T17, T18, T19 |
| 2 | **T19** — contacts and profile stop lying | D3 | anything; *verify* after T18 |
| 3 | **T21** — the thread's missing states and its accessibility | D6–D10, D13, D14, D15 | **not** with T17 — shares `ConversationPage.tsx`, `MessageBubble.tsx` |
| 4 | **T22** — one language | D11 | **last**, alone |

Spawn **T17, T18 and T20 together** — disjoint file scopes, and they are the
three that decide whether the verdict flips to an unqualified yes. **T19** can
join them but only proves itself once T18 has landed. **T21 must wait for T17**
(both open `ConversationPage.tsx` and `MessageBubble.tsx`; this is the F-11/F-12
shape the board's rule 1 exists for). **T22 runs last, alone**, or it will
collide with every string any other task writes.

D12's tab-order and landmark work is inside T21. D16 is one line in
`BarChart.tsx` and is not worth a task file — fold it into whatever next opens
`modules/analytics`.
