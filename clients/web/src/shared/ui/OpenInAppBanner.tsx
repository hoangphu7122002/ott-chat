import { useState } from 'react';
import { buildAppInviteLink } from '@web/shared/model/invite-link';
import type { InviteLink } from '@web/shared/model/invite-link';
import { useI18n } from '@web/shared/i18n';
import { isNativeApp } from '@web/shared/platform';
import { buttonClass, cardClass } from '@web/shared/ui';

/**
 * "Open in app" for a link opened in a plain browser (a phone camera scan lands here, not
 * in the installed app). Hidden inside the native shell, and after "Continue on web".
 * It navigates to `ottchat://add|join/<token>`; with no app installed nothing happens.
 */
export function OpenInAppBanner({ link }: { readonly link: InviteLink }) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(false);
  if (isNativeApp() || dismissed) return null;
  return (
    <section aria-label={t('openInApp.title')} className={`${cardClass} mb-4 space-y-3 p-4 text-center`}>
      <p className="text-sm font-medium text-text-primary">{t('openInApp.title')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <a href={buildAppInviteLink(link)} className={buttonClass('primary')}>
          {t('openInApp.open')}
        </a>
        <button type="button" className={buttonClass('secondary')} onClick={() => setDismissed(true)}>
          {t('openInApp.continue')}
        </button>
      </div>
    </section>
  );
}
