import { PerMessageAiCard } from '@web/modules/chat/components/PerMessageAiCard';
import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useAiResultsStore } from '@web/stores/aiResultsStore';

export interface AiAssistantReplyProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * FR-10.4, D-144 — renders `@ottAI` contextual reply below the message bubble
 * (outside the colored bubble, above `ReadIndicator`) using `<div>` so selectors
 * on `<p className="whitespace-pre-wrap">` keep matching original messages cleanly.
 */
export function AiAssistantReply({ message, isMine }: AiAssistantReplyProps) {
  const { t, tp } = useI18n();
  const { smartReplyEnabled, requestAsk } = useAiAssistant();
  const ask = useAiResultsStore((state) =>
    message.status === 'sent' ? state.asksByMessage[message.id] : undefined,
  );
  const setAskVisible = useAiResultsStore((state) => state.setAskVisible);
  const activeResult = ask?.results[ask.activeLang];

  return (
    <PerMessageAiCard
      message={message}
      isMine={isMine}
      enabled={smartReplyEnabled}
      entry={ask}
      regionLabel={t('ai.ask.title')}
      title={t('ai.ask.title')}
      showCached={(result) => result?.cached === true}
      extraMeta={
        activeResult !== undefined && activeResult.contextCount > 0 ? (
          <span className="text-text-muted">{tp('ai.ask.context', activeResult.contextCount)}</span>
        ) : null
      }
      loadingLabel={t('ai.ask.loading')}
      hideLabel={t('ai.ask.hide')}
      onSelectLang={(lang) => {
        if (message.status === 'sent') requestAsk(message.id, message.conversationId, lang);
      }}
      onHide={() => {
        if (message.status === 'sent') setAskVisible(message.id, false);
      }}
      onRetry={(lang) => {
        if (message.status === 'sent') requestAsk(message.id, message.conversationId, lang);
      }}
      renderBody={(result) => (
        <div className="whitespace-pre-wrap break-words text-sm leading-vn text-text-primary">
          {result.answer}
        </div>
      )}
    />
  );
}
