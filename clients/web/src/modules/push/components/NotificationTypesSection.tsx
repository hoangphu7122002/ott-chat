import { useId, useState } from 'react';
import {
  useNotificationPreferencesQuery,
  useUpdateNotificationPreferences,
} from '@web/modules/push/hooks/useNotificationPreferences';
import { NOTIFICATION_TYPE_ROWS } from '@web/modules/push/model/notificationPreferences';
import { openAndroidNotificationSettings } from '@web/modules/push/services/notificationChannels';
import { useI18n } from '@web/shared/i18n';
import { isNativeApp } from '@web/shared/platform';

/**
 * Settings, "Notification types" (FR-8.7, D-193): which phone notifications you want — messages,
 * mentions, friend requests and groups, reactions — and whether they show the message text. Each
 * switch is saved on the tap, on the server, so it holds for the Android app and every browser you use
 * (and for a notification sent while none of them is running). It decides *what* is sent; the rows
 * above it (Push notifications) decide whether *this device* receives anything.
 *
 * The switches are inert until the server has answered: it owns the defaults, and drawing a guess
 * would flash a state the person never chose. Inside the Android app one more row opens Android's own
 * screen for the per-type channels (sound, pop-up), which only the OS can change.
 */
export function NotificationTypesSection() {
  const { t } = useI18n();
  const ids = useId();
  const query = useNotificationPreferencesQuery();
  const update = useUpdateNotificationPreferences();
  const preferences = query.data;
  const ready = preferences !== undefined;

  return (
    <section
      id="settings-notification-types"
      aria-labelledby={`${ids}-title`}
      className="scroll-mt-4 divide-y divide-hairline rounded-panel border border-hairline bg-panel-bg p-5 @3xl:p-6"
    >
      <h2
        id={`${ids}-title`}
        tabIndex={-1}
        className="pb-4 text-lg font-semibold text-text-primary focus:outline-none"
      >
        {t('notifyTypes.title')}
      </h2>
      <p className="pb-3 text-xs text-text-secondary">{t('notifyTypes.intro')}</p>

      {NOTIFICATION_TYPE_ROWS.map((row) => (
        <SwitchRow
          key={row.key}
          id={`${ids}-${row.key}`}
          label={t(row.label)}
          hint={t(row.hint)}
          checked={preferences?.[row.key] ?? false}
          inert={!ready}
          onChange={(next) => {
            update.mutate({ [row.key]: next });
          }}
        />
      ))}
      <SwitchRow
        id={`${ids}-hide`}
        label={t('notifyTypes.hideContent')}
        hint={t('notifyTypes.hideContentHint')}
        checked={preferences?.hideContent ?? false}
        inert={!ready}
        onChange={(next) => {
          update.mutate({ hideContent: next });
        }}
      />

      {isNativeApp() && <AndroidChannelsRow id={`${ids}-channels`} />}

      {query.isError && !ready && (
        <p role="alert" className="pt-3 text-sm text-danger">
          {t('notifyTypes.loadError')}
        </p>
      )}
      {update.isError && (
        <p role="alert" className="pt-3 text-sm text-danger">
          {t('notifyTypes.saveError')}
        </p>
      )}
    </section>
  );
}

/** The way to Android's own per-type settings: importance (pop-up, sound) cannot be changed from the app. */
function AndroidChannelsRow({ id }: { readonly id: string }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
      <div className="min-w-0">
        <span id={`${id}-label`} className="text-sm font-medium text-text-primary">
          {t('notifyTypes.androidChannels')}
        </span>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-text-secondary">
          {t('notifyTypes.androidChannelsHint')}
        </p>
        {failed && (
          <p role="alert" className="mt-0.5 text-xs text-danger">
            {t('notifyTypes.androidChannelsFailed')}
          </p>
        )}
      </div>
      <button
        type="button"
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onClick={() => {
          setFailed(false);
          void openAndroidNotificationSettings().then((opened) => {
            if (!opened) setFailed(true);
          });
        }}
        className="tap-target inline-flex items-center justify-center rounded-field border border-hairline px-4 text-sm font-medium text-text-primary hover:bg-surface-hover"
      >
        {t('notifyTypes.androidChannelsOpen')}
      </button>
    </div>
  );
}

interface SwitchRowProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  /** Until the server has answered: the switch is drawn off and ignores taps. */
  readonly inert: boolean;
  readonly onChange: (next: boolean) => void;
}

function SwitchRow({ id, label, hint, checked, inert, onChange }: SwitchRowProps) {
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
        aria-disabled={inert}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onClick={() => {
          if (!inert) onChange(!checked);
        }}
        className={`tap-area relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors aria-disabled:opacity-60 ${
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
