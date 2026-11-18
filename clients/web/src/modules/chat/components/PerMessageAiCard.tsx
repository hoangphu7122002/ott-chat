import type { ReactNode } from 'react';
import { describeAiError } from '@web/modules/chat/model/ai';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import type { AiLang, PerMessageAiState } from '@web/stores/aiResultsStore';

const LANGS: readonly AiLang[] = ['vi', 'en'];

export interface PerMessageAiCardProps<TResult> {
  readonly message: ChatMessage;
  readonly isMine: boolean;
  readonly enabled: boolean;
  readonly entry: PerMessageAiState<TResult> | undefined;
  readonly regionLabel?: string;
  readonly title?: string;
  readonly extraMeta?: ReactNode;
  readonly showCached: (result: TResult | undefined) => boolean;
  readonly loadingLabel: string;
  readonly hideLabel: string;
  readonly onSelectLang: (lang: AiLang) => void;
  readonly onHide: () => void;
  readonly onRetry: (lang: AiLang) => void;
  readonly renderBody: (result: TResult) => ReactNode;
}

/**
 * Shared per-message AI card rendered outside the colored message bubble (above `ReadIndicator`),
 * ensuring consistent badges, language switchers, retry controls, and safe non-`<p>` markup.
 */
export function PerMessageAiCard<TResult>({
  message,
  isMine,
  enabled,
  entry,
  regionLabel,
  title,
  extraMeta,
  showCached,
  loadingLabel,
  hideLabel,
  onSelectLang,
  onHide,
  onRetry,
  renderBody,
}: PerMessageAiCardProps<TResult>) {
  const { t, text, locale } = useI18n();

  if (!enabled || message.status !== 'sent' || message.retractedAt !== undefined || !entry?.visible) {
    return null;
  }

  const activeLang = entry.activeLang;
  const activeResult = entry.results[activeLang];

  return (
    <div
      {...(regionLabel !== undefined ? { role: 'region', 'aria-label': regionLabel } : {})}
      className={`mt-1 w-full rounded-panel border border-hairline bg-panel-bg px-3 py-2 text-text-primary shadow-panel ${
        isMine ? 'self-end' : 'self-start'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-micro">
        <div className="flex flex-wrap items-center gap-1.5">
          {title !== undefined && <span className="font-semibold text-accent">{title}</span>}
          <span className="rounded-pill bg-surface-hover px-2 py-0.5 font-medium text-text-secondary">
            {t('ai.badge.generated')}
          </span>
          {showCached(activeResult) && <span className="text-text-muted">{t('ai.badge.cached')}</span>}
          {extraMeta}
        </div>

        <div className="flex items-center gap-1">
          {LANGS.map((lang) => {
            const label = t(lang === 'vi' ? 'ai.lang.vi' : 'ai.lang.en');
            const selected = activeLang === lang;
            return (
              <button
                key={lang}
                type="button"
                disabled={entry.loading}
                aria-pressed={selected}
                aria-label={t('ai.lang.switchTo', { lang: label })}
                onClick={() => onSelectLang(lang)}
                className={`tap-target inline-flex items-center justify-center rounded-pill px-2 text-micro font-semibold transition-colors pointer-fine:min-h-7 pointer-fine:min-w-7 ${
                  selected
                    ? 'bg-accent-soft text-accent ring-1 ring-accent'
                    : 'bg-surface-hover text-text-secondary hover:text-text-primary'
                }`}
              >
                {label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onHide}
            className="tap-target inline-flex items-center rounded-pill px-2 text-micro font-medium text-accent hover:bg-accent-soft pointer-fine:min-h-7"
          >
            {hideLabel}
          </button>
        </div>
      </div>

      {entry.loading ? (
        <div role="status" className="text-xs text-text-secondary">
          {loadingLabel}
        </div>
      ) : entry.error !== null ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
          <span>{text(describeAiError(entry.error, locale))}</span>
          <button
            type="button"
            onClick={() => onRetry(activeLang)}
            className="tap-target inline-flex items-center justify-center rounded-pill px-2.5 font-semibold text-accent ring-1 ring-accent/40 hover:bg-accent-soft pointer-fine:min-h-8"
          >
            {t('ai.error.retry')}
          </button>
        </div>
      ) : activeResult !== undefined ? (
        renderBody(activeResult)
      ) : null}
    </div>
  );
}
