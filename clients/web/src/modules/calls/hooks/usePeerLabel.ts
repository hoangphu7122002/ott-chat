import { useConversationsStore } from '@web/stores/conversationsStore';
import { conversationAvatar } from '@web/modules/chat/model/avatar';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * Who a call is with, as the screen draws them — the conversation list's own
 * copy of the peer's name and picture (`conversationsStore`), so a call screen
 * is the same face as the thread header and asks the API for nothing. A call
 * that outlives its conversation row (the list is reloading) falls back to the
 * unknown-person wording and the silhouette rather than blocking the screen.
 */
export function usePeerLabel(conversationId: string | null): {
  readonly name: string;
  readonly avatar: Avatar;
} {
  const { t } = useI18n();
  const conversation = useConversationsStore((state) =>
    conversationId === null ? undefined : state.conversations.find((c) => c.id === conversationId),
  );
  if (conversation === undefined) {
    return { name: t(UNKNOWN_PERSON_KEY), avatar: personAvatar({ seedFallback: conversationId ?? 'call' }) };
  }
  return {
    name: personName(conversation.peerDisplayName, t(UNKNOWN_PERSON_KEY)),
    avatar: conversationAvatar(conversation),
  };
}
