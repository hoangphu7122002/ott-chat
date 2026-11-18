import { useId, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import {
  DELETION_REASON_MAX,
  buildDeletionRequest,
  canConfirmDeletion,
} from '@web/modules/profile/accountDeletionRules';
import { deletionErrorKind, useDeleteMyAccountMutation } from '@web/modules/profile/hooks/useAccountDeletion';
import { ConfirmDialog } from '@web/shared/feedback';
import { useI18n } from '@web/shared/i18n';

const fieldClass =
  'w-full rounded-field border border-hairline bg-panel-bg px-3 py-2 text-sm text-text-primary ' +
  'placeholder:text-text-secondary focus:outline-none focus:ring-2 focus:ring-accent';

const CONSEQUENCES = [
  'profile.deleteAccount.lossMessages',
  'profile.deleteAccount.lossGroups',
  'profile.deleteAccount.lossData',
  'profile.deleteAccount.lossSignIn',
] as const;

/**
 * FR-1.10. The one destructive action here, so it names everything that is
 * lost and makes you re-type the account email before the button works. On
 * success the person is signed out: the account no longer exists to be in.
 */
export function DeleteAccountDialog({
  email,
  onCancel,
  fallbackFocus,
}: {
  readonly email: string;
  readonly onCancel: () => void;
  readonly fallbackFocus?: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  const auth = useAuthContext();
  const deletion = useDeleteMyAccountMutation();
  const ids = useId();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');

  const errorText = deletion.isError
    ? t(`profile.deleteAccount.error.${deletionErrorKind(deletion.error)}`)
    : null;

  return (
    <ConfirmDialog
      title={t('profile.deleteAccount.title')}
      body={t('profile.deleteAccount.intro')}
      confirmLabel={t('profile.deleteAccount.confirm')}
      cancelLabel={t('people.dialogCancel')}
      pending={deletion.isPending}
      confirmBlocked={!canConfirmDeletion(typed, email)}
      error={errorText}
      testIds={{
        dialog: 'delete-account-dialog',
        confirm: 'delete-account-confirm',
        error: 'delete-account-error',
      }}
      {...(fallbackFocus !== undefined && { fallbackFocus })}
      onConfirm={() =>
        deletion.mutate(buildDeletionRequest(typed, reason), {
          onSuccess: () => void auth.signOut(),
        })
      }
      onCancel={onCancel}
    >
      <ul className="list-disc space-y-1 pl-5 text-sm leading-vn text-text-secondary">
        {CONSEQUENCES.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
      <div className="space-y-1">
        <label htmlFor={`${ids}-email`} className="text-sm font-medium text-text-primary">
          {t('profile.deleteAccount.emailLabel', { email })}
        </label>
        <input
          id={`${ids}-email`}
          data-testid="delete-account-email"
          type="email"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className={fieldClass}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${ids}-reason`} className="text-sm font-medium text-text-primary">
          {t('profile.deleteAccount.reasonLabel')}
        </label>
        <textarea
          id={`${ids}-reason`}
          data-testid="delete-account-reason"
          rows={2}
          maxLength={DELETION_REASON_MAX}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className={fieldClass}
        />
      </div>
    </ConfirmDialog>
  );
}
