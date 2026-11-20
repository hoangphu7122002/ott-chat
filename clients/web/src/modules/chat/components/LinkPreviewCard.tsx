import { useLinkPreview } from '@web/modules/chat/hooks/useLinkPreview';
import { extractFirstUrl } from '@web/modules/chat/model/link-url';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';

/**
 * The card under a text bubble for the first link in it (FR-5.16, D-178).
 * Looked up lazily, when the bubble renders — never for a retracted message or
 * one the server has not stored yet. Text only: the server omits the image on
 * purpose and nothing here loads a third-party resource. Every field is a React
 * text node, so a page cannot inject markup; the whole card is one link to the
 * URL the server normalised, opened without a referrer or an opener.
 */
export function LinkPreviewCard({
  message,
  isMine,
}: {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}) {
  const { t } = useI18n();
  const eligible = message.status === 'sent' && message.kind === 'text' && message.retractedAt === undefined;
  const preview = useLinkPreview(eligible ? extractFirstUrl(message.body) : null);
  if (preview === null) return null;

  const site = preview.siteName ?? preview.host;
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={t('link.card.label', { title: preview.title })}
      data-testid="link-preview"
      className={`mt-1 flex w-full min-w-0 max-w-[20rem] flex-col gap-0.5 rounded-field border border-hairline bg-panel-bg px-3 py-2 text-left hover:bg-surface-hover ${
        isMine ? 'self-end' : 'self-start'
      }`}
    >
      <span className="ellipsis text-micro text-text-muted">{site}</span>
      <span className="line-clamp-2 break-words text-sm font-semibold text-text-primary">
        {preview.title}
      </span>
      {preview.description !== undefined && preview.description !== '' && (
        <span className="line-clamp-2 break-words text-xs text-text-secondary">{preview.description}</span>
      )}
    </a>
  );
}
