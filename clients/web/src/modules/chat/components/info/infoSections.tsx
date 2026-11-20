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
 * - **Add a section by appending one entry at the END of the array.** While
 *   tickets run in parallel, never reorder, rename or remove another ticket's
 *   entry, and never edit the context type for one section's convenience.
 *   The final order is set once, when the tickets are integrated. Release #11:
 *   header · group avatar · search · photos/files · members, with members last
 *   because it ends in Leave. C1 owns `header` and `members`, C2 the
 *   group-avatar editor, C4 search and Photos/Videos · Files.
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
import { BrowseMediaSection } from './BrowseMediaSection';
import { BrowseSearchSection } from './BrowseSearchSection';
import { GroupAvatarEditor } from './GroupAvatarEditor';
import { GroupInviteSection } from './GroupInviteSection';
import { InfoHeaderSection } from './InfoHeaderSection';
import { MembersSection } from './MembersSection';
import type { InfoSection } from './infoContext';

export type { InfoSection, InfoSectionContext } from './infoContext';

export const INFO_SECTIONS: readonly InfoSection[] = [
  // C1: who and what this conversation is.
  { id: 'header', render: (ctx) => <InfoHeaderSection ctx={ctx} /> },
  // C2: the group picture, owner only (D-122). Next to the header it changes.
  {
    id: 'group-avatar',
    render: (ctx) => <GroupAvatarEditor conversation={ctx.conversation} isOwner={ctx.isOwner} />,
  },
  // C4: search in this conversation, then its photos/videos and files (D-123).
  { id: 'browse-search', render: (ctx) => <BrowseSearchSection ctx={ctx} /> },
  { id: 'browse-media', render: (ctx) => <BrowseMediaSection ctx={ctx} /> },
  // F2 (FR-2.12, D-176): the group's invite link, owner only. Above members, which stays last
  // because it ends in Leave.
  { id: 'invite-link', render: (ctx) => <GroupInviteSection ctx={ctx} /> },
  // C1: members, roles, and the group actions (FR-2.3–2.7). Last, as in Zalo,
  // because it ends with Leave, and nothing should sit below a destructive action.
  { id: 'members', render: (ctx) => <MembersSection ctx={ctx} /> },
];
