import { useId } from 'react';
import { useProfilePrivacyMutation, useProfileQuery } from '@web/modules/profile/hooks/useProfile';
import { useI18n } from '@web/shared/i18n';

/**
 * Settings, Privacy (FR-3.9, D-173): two switches, each saved on the tap.
 *
 * Both are reciprocal and the hint under each says so, because the second half
 * ("you will not see theirs either") is what people do not expect. Neither stops
 * the app recording how far you have read (that is what keeps your unread badge
 * right on every device); they only decide what is shown.
 */
export function PrivacySection() {
  const { t } = useI18n();
  const ids = useId();
  const profile = useProfileQuery();
  const update = useProfilePrivacyMutation();

  // Shared until the server says otherwise: the default, and what an older server sends.
  const showReadReceipts = profile.data?.showReadReceipts ?? true;
  const showLastSeen = profile.data?.showLastSeen ?? true;

  return (
    <section
      id="settings-privacy"
      aria-labelledby={`${ids}-privacy`}
      className="scroll-mt-4 divide-y divide-hairline rounded-panel border border-hairline bg-panel-bg p-5 @3xl:p-6"
    >
      <h2
        id={`${ids}-privacy`}
        tabIndex={-1}
        className="pb-4 text-lg font-semibold text-text-primary focus:outline-none"
      >
        {t('profile.section.privacy')}
      </h2>
      <PrivacyRow
        id={`${ids}-receipts`}
        label={t('profile.privacy.readReceipts')}
        hint={t('profile.privacy.readReceiptsHint')}
        checked={showReadReceipts}
        onChange={(next) => {
          update.mutate({ showReadReceipts: next });
        }}
      />
      <PrivacyRow
        id={`${ids}-lastseen`}
        label={t('profile.privacy.lastSeen')}
        hint={t('profile.privacy.lastSeenHint')}
        checked={showLastSeen}
        onChange={(next) => {
          update.mutate({ showLastSeen: next });
        }}
      />
      {update.isError && (
        <p role="alert" className="pt-3 text-sm text-danger">
          {t('profile.privacy.error')}
        </p>
      )}
    </section>
  );
}

interface PrivacyRowProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
}

function PrivacyRow({ id, label, hint, checked, onChange }: PrivacyRowProps) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <span id={`${id}-label`} className="text-sm font-medium text-text-primary">
          {label}
        </span>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-text-secondary">
          {hint}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onClick={() => {
          onChange(!checked);
        }}
        className={`tap-area relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-surface-hover'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            checked ? 'start-[1.375rem]' : 'start-0.5'
          }`}
        />
      </button>
    </div>
  );
}
