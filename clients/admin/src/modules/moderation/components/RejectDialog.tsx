import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  REJECT_REASONS,
  REJECT_REASON_LABEL_KEYS,
  restoresMessage,
} from '@admin/modules/moderation/model/triage';
import type { RejectReason } from '@admin/modules/moderation/model/triage';
import { useI18n } from '@admin/shared/i18n';
import { Dialog } from '@admin/shared/ui/Dialog';

/** Picks why the retraction is doubted. A rejection always carries one. */
export function RejectDialog({
  count,
  onCancel,
  onConfirm,
}: {
  readonly count: number;
  readonly onCancel: () => void;
  readonly onConfirm: (reason: RejectReason) => void;
}) {
  const { t, formatNumber } = useI18n();
  const [reason, setReason] = useState<RejectReason>(REJECT_REASONS[0]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm(reason);
  };

  return (
    <Dialog title={t('moderation.reject.title')} onClose={onCancel}>
      <form onSubmit={submit}>
        <p className="mt-2 text-sm text-text-secondary">
          {t('moderation.reject.body', { count: formatNumber(count) })}
        </p>
        <fieldset className="mt-4 space-y-1">
          <legend className="mb-1 text-sm font-medium">{t('moderation.reject.reason')}</legend>
          {REJECT_REASONS.map((id) => (
            <label
              key={id}
              className="flex items-start gap-2 rounded-field px-1 py-1.5 text-sm pointer-coarse:min-h-tap"
            >
              <input
                type="radio"
                name="reject-reason"
                value={id}
                checked={reason === id}
                onChange={() => setReason(id)}
                className="mt-1"
              />
              <span>{t(REJECT_REASON_LABEL_KEYS[id])}</span>
            </label>
          ))}
        </fieldset>
        {restoresMessage({ decision: 'rejected', reason }) && (
          <p role="note" className="mt-3 text-sm text-text-secondary">
            {t('moderation.reject.restoreHint')}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap"
          >
            {t('accounts.cancel')}
          </button>
          <button
            type="submit"
            className="rounded-field bg-danger px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap"
          >
            {t('moderation.reject')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
