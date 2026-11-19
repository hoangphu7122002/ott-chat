import { useMessagesStore } from '@web/stores/messagesStore';
import type { SentMessage } from '@web/modules/chat/model/types';
import type { ChatService } from '@web/modules/chat/services/chatService';

/**
 * Folds one pushed `message` frame into the store (FR-3.6, FR-5.7) — BUG-014.
 *
 * Two things a pushed message is not, that a history page or a sync page is:
 *
 * - **It does not say the history is complete.** A conversation the store has
 *   no entry for starts as `EMPTY`, whose cursor `null` reads "nothing older".
 *   The app stays open for days on a phone, so a group is usually first met
 *   as a push, and that one message (and the cursor, saved to the cache) made
 *   the thread look like all of its history. The cursor is seeded to this
 *   message's `seq`, as `useSync` does for a conversation it meets first.
 * - **Its quote may be blanked.** The push is one frame for every member, so
 *   its reply preview is cut at the strictest member's history floor
 *   (`NEWEST_MEMBER_FLOOR`): one late joiner, or one member who cleared the
 *   thread, blanks the quote for everybody, and the original is not loaded to
 *   fall back on. The reply then read "unknown user, original unavailable"
 *   until a reload. The per-reader read is one page of one item
 *   (`before = seq + 1`), and only the quote is taken from it.
 */
export async function applyPushedMessage(chatService: ChatService, message: SentMessage): Promise<void> {
  const store = useMessagesStore.getState();
  const hadEntry = message.conversationId in store.byConversation;
  store.mergeMessages(message.conversationId, [message]);
  if (!hadEntry) store.setNextBeforeSeq(message.conversationId, message.seq);

  if (message.replyTo === undefined || message.replyTo.original !== null) return;
  try {
    const result = await chatService.getMessages(message.conversationId, message.seq + 1, 1);
    if (!result.ok) return;
    const fresh = result.value.items.find((item) => item.id === message.id);
    if (fresh?.replyTo?.original === undefined || fresh.replyTo.original === null) return;

    const current = useMessagesStore
      .getState()
      .byConversation[message.conversationId]?.messages.find(
        (held): held is SentMessage => held.status === 'sent' && held.id === message.id,
      );
    if (current === undefined) return;
    useMessagesStore
      .getState()
      .mergeMessages(message.conversationId, [{ ...current, replyTo: fresh.replyTo }]);
  } catch {
    // The quote stays as pushed; a history page or sync that covers it fixes it.
  }
}
