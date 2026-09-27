# The brief — make this look like a messenger people already know

Target: **Zalo and Messenger**. Not "inspired by" — a Vietnamese student should
open this and not have to learn where anything is.

Baseline screenshots of what exists today: `/tmp/ui/0*-{mobile,tablet,desktop}-*.png`.
Look at them before you write a line. What follows is what is wrong with them.

---

## What is actually wrong today

### Desktop is a phone layout stretched to 1440px
One centred column, ~840px wide, floating on grey. **There is no conversation
list on screen.** To change conversation you go back to a separate page. Every
messenger on earth puts the list and the thread side by side at this width, and
the whole reason people keep a chat app open on a desktop is seeing both.

### Debug output is shipping to users
Every bubble renders `#1`, `#7`, `#11` under the text. That is `message.seq`, an
internal ordering number. A user has no idea what it means. **It should not be on
screen at all.** Where a real messenger puts a timestamp, this puts a database
column.

### The reaction row is a picker pretending to be a summary
Every single message shows 👍❤️😂😮😢😡 — all six, always, whether or not anyone
reacted. Messenger shows *nothing* until someone reacts, then shows the emoji
that were used and a count. The picker belongs behind a hover or long-press.
Right now every message carries six emoji of noise, and a conversation is
unreadable because of it.

### "Seen by 1" on every message
Read state belongs on the **last** message, once, not on all of them.

### No identity anywhere
No avatars. No conversation header — you cannot see who you are talking to. No
sender name in group chats. The list shows a name and the word "group" or
"direct", which is a database field, not something a person needs.

### No time, no grouping, no date separators
Consecutive messages from one person render as separate identical blocks with
full spacing. There is no "Today"/"Yesterday". There is no time on anything.

### Mobile is broken, not just plain
At 390px the nav (`Chats Contacts Profile Statistics`) collides with the user's
name and the Sign out button — they overlap. The thread is a card with margins
on a grey page instead of filling the screen. The composer is cramped.

### The bubbles themselves
Dark navy `#0f172a` for your own messages, light grey for theirs, square corners,
no tail, no max-width relative to the pane, and long text clips under the
composer instead of scrolling. Zalo uses a soft blue for self; Messenger uses its
brand blue. Either is fine. Slate-900 reads as a code block, not a message.

---

## What "done" looks like

**Desktop ≥1024px** — two panes: conversation list on the left (~320–360px,
scrolls independently), thread on the right filling the rest. Conversation header
across the top of the thread with avatar and name. No outer margins; the app
fills the window.

**Tablet 768–1023px** — same two panes, list narrower, or list collapsible.

**Mobile <768px** — one pane at a time. List is the screen; tapping a
conversation pushes the thread full-bleed with a back arrow in its header. The
composer sits at the bottom and does not overlap content. **Nothing overlaps
anything at 390px, and there is no horizontal scroll at any width.**

**Every width** — messages grouped by sender with tight spacing inside a run,
avatar only on the last message of a run, timestamp on hover or at the end of a
run, a date separator between days, reactions only when they exist, read state
once at the bottom.

---

## Rules

- **Tailwind only**, as the project already uses. No new UI dependency, no
  component library, no icon package — inline SVG for icons.
- **Do not change behaviour.** No API calls added or removed, no hook rewritten,
  no state logic touched. If a component needs data it does not have, say so in
  `blocked/` rather than fetching it yourself.
- `message.seq` stays in the model and stays out of the DOM.
- Dark mode is **not** in scope. Do not add a theme toggle.
- Vietnamese text must not clip: diacritics need line-height room, and names like
  "Nguyễn Hoàng Phú" must truncate with an ellipsis rather than wrap the layout.
- Touch targets ≥44px on mobile.
- Keep `pnpm lint` and `pnpm typecheck` green. Run them before you release a task.

## The one thing to optimise for

A screenshot at 390px and one at 1440px that a person would believe came from a
real chat app. That is the bar. Everything above is how to get there.
