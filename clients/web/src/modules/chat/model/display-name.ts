import type { MemberDto } from '@chat/contract/api/member';

/**
 * What a person is called on screen, in one place (UI redesign T14).
 *
 * T10 put `displayName` on `MemberDto`, `directPeerDisplayName` on
 * `ConversationDto` and `lastMessageSenderDisplayName` beside it, and every one
 * of them is `string | null`. `null` means exactly one thing — **identity has
 * no profile row for that id** (D-104: there are no foreign keys, so a
 * membership can name a user identity never knew). It does not mean deleted: a
 * soft-deleted profile still resolves and still carries its real name, which is
 * what the soft delete is for (AGENTS rule 6).
 *
 * So `null` needs *one* fallback, used everywhere a person is drawn — the list
 * row, the thread header, the sender label above a run, the read receipt. The
 * id is emphatically not it: a row reading `8f3a-…` is the defect these fields
 * were added to remove, and it is the same defect commit 693cd0e fixed in the
 * contact list.
 */
export const UNKNOWN_PERSON = 'Unknown user';

/**
 * A display name that is safe to render: trimmed, and `UNKNOWN_PERSON` when
 * identity had nothing. An all-whitespace name counts as nothing — it would
 * otherwise draw an empty label with a colon after it in the preview line.
 */
export function personName(displayName: string | null | undefined): string {
  const trimmed = displayName?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : UNKNOWN_PERSON;
}

/**
 * `userId -> displayName` for everyone whose messages can be in this thread.
 *
 * Built from `items` **and** `formerMembers` together, which is the whole
 * reason `MemberPageDto` carries the second list: leaving a conversation is a
 * soft delete and the messages a member sent stay (GLOSSARY "Member"), so a
 * lookup over `items` alone drops the name off every message from anyone who
 * has since left. Everything that *counts* people — "N members", "seen by N" —
 * still counts `items` and only `items`.
 *
 * A name that identity could not resolve is left out rather than stored as
 * `UNKNOWN_PERSON`, so a caller can tell "not in this conversation" from "here
 * but unnamed" if it ever needs to; `personName(lookup.get(id))` collapses both
 * to the same fallback, which is what every caller today wants.
 *
 * T13 is adding `senderDisplayName` to `MessageDto` off the same join. When it
 * lands, the thread's run label can read it straight off the message and stop
 * asking this lookup — see the comment at the call site in `ConversationPage`.
 * The lookup itself stays: `ReadIndicator` names readers from `lastReadSeq`,
 * which is member state and is never on a message.
 */
export function nameByUserId(
  items: readonly MemberDto[],
  formerMembers: readonly MemberDto[] = [],
): ReadonlyMap<string, string> {
  const lookup = new Map<string, string>();
  // Former members first, so a rejoin (a fresh row in `items`) wins over the
  // stale name history kept for their older messages.
  for (const member of [...formerMembers, ...items]) {
    const name = member.displayName?.trim();
    if (name !== undefined && name.length > 0) lookup.set(member.userId, name);
  }
  return lookup;
}

/**
 * Up to two initials, from the first and last word — "Nguyễn Hoàng Phú" → "NP".
 * Uppercased with the Vietnamese locale so `đ` becomes `Đ` rather than falling
 * back to `D`.
 */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/u).filter((word) => word.length > 0);
  if (words.length === 0) return '?';
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  return `${first.slice(0, 1)}${last.slice(0, 1)}`.toLocaleUpperCase('vi-VN');
}
