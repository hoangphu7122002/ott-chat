import type { ModerationEntryDto } from '@chat/contract/api/admin';
import { sameSenderEntries } from '@admin/modules/moderation/model/view';
import { REJECT_REASON_LABEL_KEYS } from '@admin/modules/moderation/model/triage';
import type { Review } from '@admin/modules/moderation/model/triage';
import { useI18n } from '@admin/shared/i18n';

/**
 * The context under an expanded row: the full content, who reported it, and the
 * history. The API returns no reporter, and says so rather than leaving a blank;
 * the history is the entry's own timeline plus the sender's other removed
 * messages among those loaded.
 */
export function EntryDetails({
  entry,
  loaded,
  review,
}: {
  readonly entry: ModerationEntryDto;
  readonly loaded: readonly ModerationEntryDto[];
  readonly review: Review | undefined;
}) {
  const { t, formatDateTime } = useI18n();
  const others = sameSenderEntries(loaded, entry);
  const body = entry.body !== null && entry.body.length > 0 ? entry.body : null;

  return (
    <div className="grid gap-4 text-sm md:grid-cols-[2fr_1fr]">
      <div className="min-w-0">
        <h3 className="mb-1 text-xs font-semibold text-text-secondary">{t('moderation.detail.content')}</h3>
        {body === null ? (
          <p className="text-text-muted">{t('moderation.noText')}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words">{body}</p>
        )}
        <h3 className="mt-3 mb-1 text-xs font-semibold text-text-secondary">
          {t('moderation.detail.reporter')}
        </h3>
        <p className="text-text-muted">{t('moderation.detail.reporterNone')}</p>
      </div>

      <div className="min-w-0">
        <h3 className="mb-1 text-xs font-semibold text-text-secondary">{t('moderation.detail.history')}</h3>
        <ol className="space-y-1 border-l border-hairline pl-3">
          <li>{t('moderation.detail.sent', { time: formatDateTime(entry.sentAt) })}</li>
          <li>
            {t('moderation.detail.retracted', {
              time: formatDateTime(entry.retractedAt),
              reason: entry.reason,
            })}
          </li>
          {review !== undefined && (
            <li>
              {t('moderation.detail.decision', {
                decision: t(
                  review.decision === 'approved'
                    ? 'moderation.review.approved'
                    : 'moderation.review.rejected',
                ),
                time: formatDateTime(review.at),
              })}
              {review.restored && (
                <span className="block text-text-secondary">{t('moderation.detail.restored')}</span>
              )}
              {review.reason !== undefined && (
                <span className="block text-text-secondary">
                  {t('moderation.detail.decisionReason', {
                    reason: t(REJECT_REASON_LABEL_KEYS[review.reason]),
                  })}
                </span>
              )}
            </li>
          )}
        </ol>
        {others.length > 0 && (
          <p className="mt-2 text-text-secondary">
            {t('moderation.detail.sameSender', { name: entry.senderName, count: others.length })}
          </p>
        )}
      </div>
    </div>
  );
}
