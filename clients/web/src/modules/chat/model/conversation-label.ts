import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageKey } from '@web/shared/i18n';
import { UNKNOWN_PERSON_KEY, personName } from './display-name';

/**
 * What a conversation is called on a screen that lists it (the forward picker).
 * The same three cases `ConversationListItem` draws — a group's name, a direct
 * conversation's peer, `Direct message` when nobody else is in it yet — as a
 * pure function, so a picker needs neither the row component nor a copy of its
 * rules.
 */
export function conversationLabel(conversation: ConversationDto, t: (key: MessageKey) => string): string {
  if (conversation.kind === 'group') {
    const name = conversation.name?.trim();
    return name !== undefined && name.length > 0 ? name : t('row.unnamedGroup');
  }
  if (conversation.peerUserId === null) return t('row.directMessage');
  return personName(conversation.peerDisplayName, t(UNKNOWN_PERSON_KEY));
}
