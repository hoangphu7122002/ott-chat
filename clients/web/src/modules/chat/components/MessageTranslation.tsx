import { useMessageTranslation } from '@web/modules/chat/hooks/useMessageTranslation';
import { describeAiError } from '@web/modules/chat/model/ai';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import type { AiLang } from '@web/stores/aiResultsStore';

export interface MessageTranslationProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

const LANGS: readonly AiLang[] = ['vi', 'en'];

/**
 * Renders the translated message outside the colored bubble (sibling below,
 * above `ReadIndicator`), using `<div>` rather than `<p className="whitespace-pre-wrap">`
 * so message-body selectors keep matching original message bubbles cleanly.
 */
export function MessageTranslation({ message, isMine }: MessageTranslationProps) {
  const { t, text, locale } = useI18n();
  const { translateEnabled, requestTranslate } = useMessageTranslation();
  const translation = useAiResultsStore((state) =>
    message.status === 'sent' ? state.translationsByMessage[message.id] : undefined,
  );
  const setTranslationVisible = useAiResultsStore((state) => state.setTranslationVisible);

  if (
    !translateEnabled ||
    message.status !== 'sent' ||
    message.retractedAt !== undefined ||
    translation === undefined ||
    !translation.visible
  ) {
    return null;
  }

  const activeLang = translation.activeLang;
  const activeResult = translation.results[activeLang];

  return (
    <div
      className={`mt-1 w-full rounded-panel border border-hairline bg-panel-bg px-3 py-2 text-text-primary shadow-panel ${
        isMine ? 'self-end' : 'self-start'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-micro">
        <div className="flex items-center gap-1.5">
          <span className="rounded-pill bg-surface-hover px-2 py-0.5 font-medium text-text-secondary">
            {t('ai.badge.generated')}
          </span>
          {activeResult?.cached === true && !activeResult.skipped && (
            <span className="text-text-muted">{t('ai.badge.cached')}</span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {LANGS.map((lang) => {
            const label = t(lang === 'vi' ? 'ai.lang.vi' : 'ai.lang.en');
            const selected = activeLang === lang;
            return (
              <button
                key={lang}
                type="button"
                disabled={translation.loading}
                aria-pressed={selected}
                aria-label={t('ai.lang.switchTo', { lang: label })}
                onClick={() => requestTranslate(message.id, message.conversationId, lang)}
                className={`tap-target inline-flex items-center justify-center rounded-pill px-2 text-micro font-semibold transition-colors pointer-fine:min-h-7 pointer-fine:min-w-7 ${
                  selected
                    ? 'bg-accent-soft text-accent-fg ring-1 ring-accent'
                    : 'bg-surface-hover text-text-secondary hover:text-text-primary'
                }`}
              >
                {label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setTranslationVisible(message.id, false)}
            className="tap-target inline-flex items-center rounded-pill px-2 text-micro font-medium text-accent-fg hover:bg-accent-soft pointer-fine:min-h-7"
          >
            {t('ai.translate.showOriginal')}
          </button>
        </div>
      </div>

      {translation.loading ? (
        <div role="status" className="text-xs text-text-secondary">
          {t('ai.translate.translating')}
        </div>
      ) : translation.error !== null ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
          <span>{text(describeAiError(translation.error, locale))}</span>
          <button
            type="button"
            onClick={() => requestTranslate(message.id, message.conversationId, activeLang)}
            className="tap-target inline-flex items-center justify-center rounded-pill px-2.5 font-semibold text-accent-fg ring-1 ring-accent/40 hover:bg-accent-soft pointer-fine:min-h-8"
          >
            {t('ai.error.retry')}
          </button>
        </div>
      ) : activeResult?.skipped === true ? (
        <div className="text-xs italic text-text-secondary">{t('ai.translate.sameLanguage')}</div>
      ) : activeResult !== undefined ? (
        <div className="whitespace-pre-wrap break-words text-sm leading-vn text-text-primary">
          {activeResult.text}
        </div>
      ) : null}
    </div>
  );
}
