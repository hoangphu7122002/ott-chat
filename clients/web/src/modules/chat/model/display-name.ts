import type { MemberDto } from '@chat/contract/api/member';
import type { MessageKey } from '@web/shared/i18n';

/**
 * What a person is called on screen, in one place (UI redesign T14).
 *
 * T10 put `displayName` on `MemberDto`, `peerDisplayName` on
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
/**
 * The catalogue key for that one fallback (T22). It was the literal
 * `'Unknown user'` until this module learned the app has two languages; making
 * it a key is what moves the *wording* decision into `en.ts`/`vi.ts` while the
 * *rule* — "identity had nothing, so say one thing, never an id" — stays here.
 */
export const UNKNOWN_PERSON_KEY = 'person.unknown' satisfies MessageKey;

/**
 * A display name that is safe to render: trimmed, and `unknown` when identity
 * had nothing. An all-whitespace name counts as nothing — it would otherwise
 * draw an empty label with a colon after it in the preview line.
 *
 * The fallback is a **parameter**, not a constant this file reads out of a
 * catalogue, because this function is pure and has no locale: the caller has
 * the hook, so the caller passes `t(UNKNOWN_PERSON_KEY)`. Making it a default
 * argument would have been the same runtime fallback `vi.ts`'s type exists to
 * forbid — every call site that forgot would be English forever and nothing
 * would say so.
 */
export function personName(displayName: string | null | undefined, unknown: string): string {
  const trimmed = displayName?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : unknown;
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
 *
 * **The implementation moved to `@web/shared/model/avatar` (T17, lifted out of
 * `modules/chat` by T25)** and is re-exported
 * here so the old import path still resolves. Initials are only ever drawn
 * inside an avatar, and an avatar has to choose between an image, initials and
 * a silhouette in one breath; splitting that choice across two files is how
 * four private copies of this function came to exist — in `MessageBubble`,
 * `ContactsPage`, `ProfilePage` and `ShellLayout` — two of which cut the name
 * at the wrong words.
 *
 * Prefer `personAvatar`/`groupAvatar`/`conversationAvatar` over calling this
 * directly: they answer the whole question, including the colour and the shape.
 */
export { initialsOf } from '@web/shared/model/avatar';

/**
 * Display-name rules mirrored from `services/identity/internal/domain/display-name.ts`
 * (FR-1.3): 1–50 characters after trimming, with no control characters.
 */
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 50;

const CONTROL_CHAR_PATTERN = /\p{Cc}/u;

export function isValidDisplayName(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.length < DISPLAY_NAME_MIN || trimmed.length > DISPLAY_NAME_MAX) {
    return false;
  }
  return !CONTROL_CHAR_PATTERN.test(trimmed);
}

export function normaliseDisplayName(input: string): string | null {
  return isValidDisplayName(input) ? input.trim() : null;
}
