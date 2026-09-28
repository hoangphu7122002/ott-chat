import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import type { Avatar } from '@web/shared/model/avatar';
import { groupAvatar, personAvatar } from '@web/shared/model/avatar';

/**
 * The one chat-shaped question about an avatar: **which avatar is a
 * `ConversationDto`?**
 *
 * Everything else — the palette, the hash, the initials, the shape, the
 * fallback silhouettes — moved to `@web/shared/model/avatar` (T25), because
 * `chat`, `contacts`, `profile` and `shared/layouts`'s rail button all draw a
 * person and only one of them is chat. What is left here is the part that
 * genuinely needs a chat contract type, so `shared/` names no service's wire
 * format.
 *
 * Import the generic model from `@web/shared/model/avatar` directly; this
 * module deliberately does not re-export it, so nothing outside `chat` ends up
 * depending on `chat` for something that is not chat's.
 *
 * A pure model module (ADR-007 §1): no React, no DOM, no fetch.
 */

/**
 * The avatar for a row in the conversation list, or for a thread header — the
 * two places that draw the *same* conversation and used to disagree about it.
 *
 * A direct conversation is an avatar **of its peer**, so it takes the peer's
 * id, the peer's name and the peer's picture (`peerAvatarUrl`, D-122 — QA-1:
 * it was on the wire and never drawn). `ConversationDto.avatarUrl` is a
 * group's picture and is documented as always `null` for a direct
 * conversation, so it is deliberately not read for one.
 */
export function conversationAvatar(conversation: ConversationDto): Avatar {
  if (conversation.kind === 'group') {
    return groupAvatar({
      conversationId: conversation.id,
      name: conversation.name,
      avatarUrl: conversation.avatarUrl,
    });
  }
  return personAvatar({
    userId: conversation.peerUserId,
    displayName: conversation.peerDisplayName,
    avatarUrl: conversation.peerAvatarUrl ?? null,
    seedFallback: conversation.id,
  });
}

/**
 * `userId -> avatarUrl` for everyone whose messages can be in this thread —
 * the picture beside a run (QA-1). The same two lists and the same precedence
 * as `nameByUserId`: `formerMembers` first so a current row (`items`) wins,
 * because a person who left still has messages here and still has a face.
 *
 * Only real pictures are kept: a member with no avatar is simply absent, so
 * `lookup.get(id) ?? null` is "draw the initials".
 */
export function avatarUrlByUserId(
  items: readonly MemberDto[],
  formerMembers: readonly MemberDto[] = [],
): ReadonlyMap<string, string> {
  const lookup = new Map<string, string>();
  for (const member of [...formerMembers, ...items]) {
    const url = member.avatarUrl?.trim();
    if (url !== undefined && url.length > 0) lookup.set(member.userId, url);
    else lookup.delete(member.userId);
  }
  return lookup;
}
