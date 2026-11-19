import { PerMessageAiCard } from '@web/modules/chat/components/PerMessageAiCard';
import { useMessageTranslation } from '@web/modules/chat/hooks/useMessageTranslation';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useAiResultsStore } from '@web/stores/aiResultsStore';

export interface MessageTranslationProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * Renders the translated message outside the colored bubble (sibling below,
 * above `ReadIndicator`), using `<div>` rather than `<p className="whitespace-pre-wrap">`
 * so message-body selectors keep matching original message bubbles cleanly.
 */
export function MessageTranslation({ message, isMine }: MessageTranslationProps) {
  const { t } = useI18n();
  const { translateEnabled, requestTranslate } = useMessageTranslation();
  const translation = useAiResultsStore((state) =>
    message.status === 'sent' ? state.translationsByMessage[message.id] : undefined,
  );
  const setTranslationVisible = useAiResultsStore((state) => state.setTranslationVisible);

  return (
    <PerMessageAiCard
      message={message}
      isMine={isMine}
      enabled={translateEnabled}
      entry={translation}
      showCached={(result) => result?.cached === true && !result.skipped}
      loadingLabel={t('ai.translate.translating')}
      hideLabel={t('ai.translate.showOriginal')}
      onSelectLang={(lang) => {
        if (message.status === 'sent') requestTranslate(message.id, message.conversationId, lang);
      }}
      onHide={() => {
        if (message.status === 'sent') setTranslationVisible(message.id, false);
      }}
      onRetry={(lang) => {
        if (message.status === 'sent') requestTranslate(message.id, message.conversationId, lang);
      }}
      renderBody={(result) =>
        result.skipped === true ? (
          <div className="text-xs italic text-text-secondary">{t('ai.translate.sameLanguage')}</div>
        ) : (
          <div className="whitespace-pre-wrap break-words text-sm leading-vn text-text-primary">
            {result.text}
          </div>
        )
      }
    />
  );
}
