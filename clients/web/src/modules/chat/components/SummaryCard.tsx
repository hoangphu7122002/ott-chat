import { useConversationSummary } from '@web/modules/chat/hooks/useConversationSummary';
import { describeAiError } from '@web/modules/chat/model/ai';
import { useI18n } from '@web/shared/i18n';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import type { AiLang } from '@web/stores/aiResultsStore';

export interface SummaryCardProps {
  readonly conversationId: string;
}

const LANGS: readonly AiLang[] = ['vi', 'en'];

/**
 * Collapsible summary card mounted between the thread header and the scrolling
 * message pane (`D-143`). Plain text rendering only — never `dangerouslySetInnerHTML`,
 * and never prints internal `seq` numbers.
 */
export function SummaryCard({ conversationId }: SummaryCardProps) {
  const { t, tp, text, locale } = useI18n();
  const { summarizeEnabled, requestSummarize } = useConversationSummary();
  const summary = useAiResultsStore((state) => state.summariesByConversation[conversationId]);
  const setSummaryVisible = useAiResultsStore((state) => state.setSummaryVisible);

  if (!summarizeEnabled || summary === undefined || !summary.visible) return null;

  const activeLang = summary.targetLang;
  const activeResult = summary.results[activeLang];

  return (
    <section
      aria-label={t('ai.summarize.title')}
      className="shrink-0 border-b border-hairline bg-panel-bg px-pane-x py-2.5 shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SparklesIcon />
          <h3 className="text-xs font-semibold text-text-primary">{t('ai.summarize.title')}</h3>
          <span className="rounded-pill bg-surface-hover px-2 py-0.5 text-micro font-medium text-text-secondary">
            {t('ai.badge.generated')}
          </span>
          {activeResult !== undefined && (
            <span className="text-micro text-text-muted">
              {tp('ai.summarize.basedOn', activeResult.messageCount)}
            </span>
          )}
          {activeResult?.cached === true && (
            <span className="text-micro text-text-muted">{t('ai.badge.cached')}</span>
          )}
          {activeResult?.truncated === true && (
            <span className="text-micro text-text-muted">{t('ai.summarize.truncated')}</span>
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
                disabled={summary.loading}
                aria-pressed={selected}
                aria-label={t('ai.lang.switchTo', { lang: label })}
                onClick={() => requestSummarize(conversationId, summary.fromSeq, summary.toSeq, lang)}
                className={`tap-target inline-flex items-center justify-center rounded-pill px-2 text-xs font-semibold transition-colors pointer-fine:min-h-8 pointer-fine:min-w-8 ${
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
            onClick={() => setSummaryVisible(conversationId, false)}
            aria-label={t('ai.summarize.close')}
            title={t('ai.summarize.close')}
            className="tap-target inline-flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover hover:text-text-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
          >
            <CloseIcon />
          </button>
        </div>
      </div>

      <div className="max-h-48 overflow-y-auto pr-1">
        {summary.loading ? (
          <div role="status" className="text-xs text-text-secondary">
            {t('ai.summarize.loading')}
          </div>
        ) : summary.error !== null ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
            <span>{text(describeAiError(summary.error, locale))}</span>
            <button
              type="button"
              onClick={() => requestSummarize(conversationId, summary.fromSeq, summary.toSeq, activeLang)}
              className="tap-target inline-flex items-center justify-center rounded-pill px-2.5 font-semibold text-accent-fg ring-1 ring-accent/40 hover:bg-accent-soft pointer-fine:min-h-8"
            >
              {t('ai.error.retry')}
            </button>
          </div>
        ) : activeResult !== undefined ? (
          <div className="whitespace-pre-wrap break-words text-sm leading-vn text-text-primary">
            {activeResult.summary}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Inline SVG icon (`BRIEF.md` forbids icon packages). */
function SparklesIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-4 shrink-0 text-accent-fg"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10 2.5 11.6 7l4.4 1.6-4.4 1.6L10 14.5l-1.6-4.3L4 8.6 8.4 7 10 2.5Z"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.5 13.5 16.2 15l1.3.7-1.3.7-.7 1.3-.7-1.3-1.3-.7 1.3-.7.7-1.5Z"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
    </svg>
  );
}
