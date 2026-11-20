import { useState } from 'react';
import {
  buildAndroidIntentUrl,
  hasChosenWeb,
  rememberWebChoice,
  shouldOfferOpenInApp,
} from '@web/shared/model/open-in-app';
import type { KeyValueStorage } from '@web/shared/model/open-in-app';
import { buildInviteLink, publicWebOrigin } from '@web/shared/model/invite-link';
import type { InviteLink } from '@web/shared/model/invite-link';
import { useI18n } from '@web/shared/i18n';
import { isNativeApp } from '@web/shared/platform';
import { buttonClass, cardClass } from '@web/shared/ui';

function localStorageOrNull(): KeyValueStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * "Open in app" for an invite link opened in an Android phone browser (a camera scan
 * lands here, not in the installed app). Shown on the sign-in screen too, so the app
 * can take the link before anyone signs in on the web. Never on a desktop, iOS, or
 * inside the native shell; hidden for good after "Continue on web".
 *
 * The button is an `intent://` link: Chrome opens the app from a tap, or falls back to
 * the https page when it is not installed. "Continue on web" is always visible.
 */
export function OpenInAppBanner({ link }: { readonly link: InviteLink }) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(() => hasChosenWeb(localStorageOrNull()));
  if (dismissed || !shouldOfferOpenInApp(navigator.userAgent, isNativeApp())) return null;
  const pageUrl = buildInviteLink(publicWebOrigin(undefined, window.location.origin), link);
  return (
    <section aria-label={t('openInApp.title')} className={`${cardClass} mb-4 space-y-3 p-4 text-center`}>
      <p className="text-sm font-medium text-text-primary">{t('openInApp.title')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <a href={buildAndroidIntentUrl(link, pageUrl)} className={buttonClass('primary')}>
          {t('openInApp.open')}
        </a>
        <button
          type="button"
          className={buttonClass('secondary')}
          onClick={() => {
            rememberWebChoice(localStorageOrNull());
            setDismissed(true);
          }}
        >
          {t('openInApp.continue')}
        </button>
      </div>
    </section>
  );
}
