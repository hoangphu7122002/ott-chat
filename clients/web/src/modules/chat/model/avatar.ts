import type { ConversationDto } from '@chat/contract/api/conversation';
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
 * id and the peer's name; `ConversationDto.avatarUrl` is a group's picture and
 * is documented as always `null` for a direct conversation, so it is
 * deliberately not read here. (There is no `peerAvatarUrl` on the wire yet —
 * see the note in `docs/ui-redesign/tasks/done/T17.md`.)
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
    seedFallback: conversation.id,
  });
}
