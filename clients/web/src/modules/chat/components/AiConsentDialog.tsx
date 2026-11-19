import { useEffect, useState } from 'react';
import { AI_PRIVACY_NOTICE_TEXT, AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import type { ApiError } from '@web/api';
import { Sheet, primaryButton, secondaryButton } from '@web/modules/chat/components/info/Sheet';
import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { useConversationSummary } from '@web/modules/chat/hooks/useConversationSummary';
import { useMessageTranslation } from '@web/modules/chat/hooks/useMessageTranslation';
import { describeAiError } from '@web/modules/chat/model/ai';
import { useI18n } from '@web/shared/i18n';
import { useAiResultsStore } from '@web/stores/aiResultsStore';

/**
 * Privacy consent dialog shown before a user's first AI invocation (or when
 * `AI_PRIVACY_NOTICE_VERSION` is bumped on the backend, `D-142`, `D-143`).
 * Mounted once at the thread level and driven via `pendingConsent` in `aiResultsStore`.
 */
export function AiConsentDialog() {
  const { t, text, locale } = useI18n();
  const pending = useAiResultsStore((state) => state.pendingConsent);
  const closeConsentPrompt = useAiResultsStore((state) => state.closeConsentPrompt);
  const { status, acceptConsent } = useAiStatus();
  const { runTranslate } = useMessageTranslation();
  const { runSummarize } = useConversationSummary();
  const { runAsk } = useAiAssistant();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    setError(null);
    setSubmitting(false);
  }, [pending]);

  if (pending === null) return null;

  const noticeLocale = locale === 'vi' ? 'vi' : 'en';
  const noticeText = AI_PRIVACY_NOTICE_TEXT[noticeLocale];
  const noticeVersion = status?.noticeVersion ?? AI_PRIVACY_NOTICE_VERSION;

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    closeConsentPrompt();
  };

  const handleAgree = () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const feature = pending.kind === 'ask' ? 'smart_reply' : pending.kind;
    void acceptConsent(feature).then((result) => {
      setSubmitting(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const action = pending;
      closeConsentPrompt();
      if (action.kind === 'translate') {
        void runTranslate(action.messageId, action.conversationId, action.targetLang);
      } else if (action.kind === 'ask') {
        void runAsk(action.messageId, action.conversationId, action.targetLang);
      } else {
        void runSummarize(action.conversationId, action.fromSeq, action.toSeq, action.targetLang);
      }
    });
  };

  return (
    <Sheet
      title={t('ai.consent.title')}
      onClose={handleClose}
      footer={
        <>
          <button type="button" onClick={handleClose} disabled={submitting} className={secondaryButton}>
            {t('ai.consent.cancel')}
          </button>
          <button type="button" onClick={handleAgree} disabled={submitting} className={primaryButton}>
            {submitting ? t('ai.consent.agreeing') : t('ai.consent.agree')}
          </button>
        </>
      }
    >
      <p className="text-sm leading-vn text-text-primary">{noticeText}</p>
      <p className="mt-2 text-xs text-text-muted">{t('ai.consent.version', { version: noticeVersion })}</p>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {text(describeAiError(error, locale))}
        </p>
      )}
    </Sheet>
  );
}
