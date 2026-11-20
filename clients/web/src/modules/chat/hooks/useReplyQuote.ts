import { useAuthContext } from '@web/modules/auth';
import { buildQuote } from '@web/modules/chat/model/reply-quote';
import { formatDuration } from '@web/modules/chat/model/voice-media';
import type { QuoteView } from '@web/modules/chat/model/reply-quote';
import { personName, UNKNOWN_PERSON_KEY } from '@web/modules/chat/model/display-name';
import type { ReplyToDto } from '@chat/contract/api/message';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useI18n } from '@web/shared/i18n';

export interface QuoteWording {
  readonly quote: QuoteView;
  /** Who said it, in the reader's language: "You", a name, or the one unknown-person fallback. */
  readonly name: string;
  /** The line under the name. */
  readonly line: string;
  readonly italic: boolean;
}

/**
 * The quoted block of a reply, ready to draw (FR-5.7): `buildQuote` over the
 * one message this pointer names, plus the words.
 *
 * The selector returns that single message (a stable reference until it
 * changes), not the list, so a thread of replies does not re-render every
 * quote on every incoming message.
 */
export function useReplyQuote(conversationId: string, replyTo: ReplyToDto): QuoteWording {
  const { t } = useI18n();
  const auth = useAuthContext();
  const selfId = auth.status === 'signedIn' ? auth.user.id : null;
  const live = useMessagesStore((state) =>
    state.byConversation[conversationId]?.messages.find(
      (message) => message.status === 'sent' && message.id === replyTo.messageId,
    ),
  );
  const quote = buildQuote(replyTo, live === undefined ? [] : [live]);

  const name =
    quote.senderId !== null && quote.senderId === selfId
      ? t('reply.you')
      : personName(quote.senderName, t(UNKNOWN_PERSON_KEY));

  switch (quote.body.kind) {
    case 'text':
      return { quote, name, line: quote.body.text, italic: false };
    case 'media':
      return {
        quote,
        name,
        line:
          quote.body.durationMs === undefined
            ? t(`reply.media.${quote.body.media}`)
            : `${t(`reply.media.${quote.body.media}`)} · ${formatDuration(quote.body.durationMs)}`,
        italic: false,
      };
    case 'poll':
      return { quote, name, line: `${t('reply.media.poll')}: ${quote.body.text}`, italic: false };
    case 'retracted':
      return { quote, name, line: t('bubble.retracted'), italic: true };
    case 'unavailable':
      return { quote, name, line: t('reply.unavailable'), italic: true };
  }
}
