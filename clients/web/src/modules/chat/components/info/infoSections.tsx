/**
 * The conversation info drawer's sections, in order (C1, plan §5).
 *
 * ## The contract (APPEND-ONLY)
 *
 * `ConversationInfoPage` renders the drawer's frame (title bar, Back, the
 * scrolling body) and then every entry of `INFO_SECTIONS`, in array order,
 * each with the same `InfoSectionContext`. It knows nothing about any
 * section.
 *
 * - **Add a section by appending one entry at the END of the array.** Never
 *   reorder, rename or remove another ticket's entry, and never edit the
 *   context type for one section's convenience. Release #11: C1 owns
 *   `header` and `members`, C2 appends the group-avatar editor, C4 appends
 *   Photos/Videos · Files and Search.
 * - `id` is unique and stable. It is the React key and the section's
 *   `data-info-section` attribute, which is what a test asks for.
 * - `render(ctx)` returns **your own component**, e.g.
 *   `render: (ctx) => <GroupAvatarEditor ctx={ctx} />`. It is called as a plain
 *   function inside the drawer's render, so it must not call hooks itself.
 *   Put hooks in the component it returns.
 * - Return `null` to hide the section for this conversation (a group-only
 *   editor on a direct chat, an owner-only control for a member).
 * - A section draws its own heading and spacing. The frame adds a hairline
 *   between sections and nothing else.
 * - Strings go through `useI18n()` under your ticket's reserved key prefix.
 *
 * ## What `ctx` promises
 *
 * - `members` is `MemberPageDto.items`, who is in the conversation now: the
 *   only list anything may count or offer as a person to act on.
 * - `formerMembers` is everyone who was a member and is not now. It is only
 *   there so an old message or a system line can be named. Never count it and
 *   never list it as a member (plan §4).
 * - `namesByUserId` is the lookup over both lists (`nameByUserId`).
 * - `isOwner` is `conversation.ownerId === me.userId` for a group, and
 *   always false for a direct conversation. The server still decides; this
 *   only decides what to offer.
 * - `close()` leaves `/c/$conversationId/info` for the thread underneath:
 *   history Back when the drawer was opened from the thread, otherwise a
 *   replace-navigation, so the drawer never piles up history entries.
 */
import { GroupAvatarEditor } from './GroupAvatarEditor';
import { InfoHeaderSection } from './InfoHeaderSection';
import { MembersSection } from './MembersSection';
import type { InfoSection } from './infoContext';

export type { InfoSection, InfoSectionContext } from './infoContext';

export const INFO_SECTIONS: readonly InfoSection[] = [
  // C1: who and what this conversation is.
  { id: 'header', render: (ctx) => <InfoHeaderSection ctx={ctx} /> },
  // C1: members, roles, and the group actions (FR-2.3–2.7).
  { id: 'members', render: (ctx) => <MembersSection ctx={ctx} /> },
  // Append below this line: C2 (group avatar), C4 (gallery, search).
  // C2: the group picture, owner only (D-122).
  {
    id: 'group-avatar',
    render: (ctx) => <GroupAvatarEditor conversation={ctx.conversation} isOwner={ctx.isOwner} />,
  },
];
