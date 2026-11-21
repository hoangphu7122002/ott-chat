import { useId } from 'react';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { settingRowState, useBackgroundNotifySetting } from '@web/shared/notifications';
import type { SettingStatus } from '@web/shared/notifications';
import { isNativeApp } from '@web/shared/platform';

const STATUS_KEY: Record<SettingStatus, MessageKey> = {
  on: 'notify.status.on',
  off: 'notify.status.off',
  default: 'notify.status.default',
  denied: 'notify.status.denied',
  unsupported: 'notify.status.unsupported',
};

/**
 * Settings: "Desktop and background notifications" (D-190, layer 3).
 *
 * The one place the browser is asked for notification permission, and only on this tap —
 * never on load. The status line says what the browser answered; a denied or unsupported
 * browser gets the switch greyed out and words that say where to fix it, because the page
 * cannot re-ask once the browser has said no. Hidden in the native Android shell, whose
 * notifications will be FCM's.
 */
export function BackgroundNotificationsRow({ className }: { readonly className: string }) {
  const { t } = useI18n();
  const id = useId();
  const setting = useBackgroundNotifySetting();
  if (isNativeApp()) return null;

  const row = settingRowState(setting.permission, setting.enabled);
  return (
    <div className={className} data-testid="background-notifications-row">
      <div className="min-w-0 flex-1">
        <span id={`${id}-label`} className="block text-sm font-medium text-text-primary">
          {t('notify.row.title')}
        </span>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-text-secondary">
          {t('notify.row.hint')}
        </p>
        <p
          id={`${id}-status`}
          data-status={row.status}
          role="status"
          className={`mt-0.5 text-xs ${row.status === 'denied' ? 'text-danger' : 'text-text-secondary'}`}
        >
          {t(STATUS_KEY[row.status])}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={row.checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint ${id}-status`}
        disabled={row.disabled}
        onClick={() => {
          void setting.toggle();
        }}
        className={`tap-area relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
          row.checked ? 'bg-accent' : 'bg-surface-hover'
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            row.checked ? 'start-[1.375rem]' : 'start-0.5'
          }`}
        />
      </button>
    </div>
  );
}
