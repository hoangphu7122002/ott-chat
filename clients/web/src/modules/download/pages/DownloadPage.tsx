import { CopyValue } from '@web/modules/download/components/CopyValue';
import { QrCode } from '@web/modules/download/components/QrCode';
import { useApkInfo } from '@web/modules/download/hooks/useApkInfo';
import {
  DOWNLOAD_PAGE_PATH,
  apkPath,
  detectPlatform,
  formatBytes,
  isInAppBrowser,
} from '@web/modules/download/model/apkInfo';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';

export interface DownloadPageProps {
  /** Tests only. Real renders read `navigator`. */
  readonly userAgent?: string;
  readonly maxTouchPoints?: number;
  /** Tests only. Real renders read `window.location.origin`. */
  readonly origin?: string;
}

const cardClass = 'space-y-3 rounded-panel border border-hairline bg-panel-bg p-5';
const headingClass = 'text-lg font-semibold text-text-primary';

/**
 * `/download` — public (no sign-in), the canonical place to get the Android app.
 * One page, four audiences, chosen from the user agent:
 *
 * - **Android** — a big *Download APK* button, then the install steps.
 * - **Android inside Zalo / Facebook** — those browsers swallow downloads, so
 *   the page says "open in Chrome" and offers the link to copy instead.
 * - **Desktop** — a QR code to this very page (scan, then download on the phone).
 * - **iPhone / iPad** — there is no iOS app; use the web version.
 *
 * Everyone gets the version, size, date and the two SHA-256 values that let the
 * file be checked. The copy never tells anyone to turn Play Protect off.
 */
export function DownloadPage({ userAgent, maxTouchPoints, origin }: DownloadPageProps) {
  const { t, formatNumber, locale } = useI18n();
  const info = useApkInfo();
  const ua = userAgent ?? navigator.userAgent;
  const platform = detectPlatform(ua, maxTouchPoints ?? navigator.maxTouchPoints);
  const pageUrl = `${origin ?? window.location.origin}${DOWNLOAD_PAGE_PATH}`;

  return (
    <main className="min-h-full w-full bg-app-bg px-5 py-8">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <a
          href="/"
          className="tap-area inline-block text-sm font-medium text-text-secondary underline underline-offset-2"
        >
          {t('download.back')}
        </a>
        <h1 className="text-2xl font-semibold text-text-primary">{t('download.title')}</h1>

        {info === undefined && (
          <p role="status" className="text-sm text-text-secondary">
            {t('download.loading')}
          </p>
        )}
        {info === null && (
          <p className={`${cardClass} text-sm text-text-secondary`}>{t('download.unavailable')}</p>
        )}
        {info && (
          <Published
            info={info}
            platform={platform}
            inApp={isInAppBrowser(ua)}
            pageUrl={pageUrl}
            subtitle={t('download.subtitle', {
              version: info.version,
              size: formatBytes(info.sizeBytes, formatNumber),
              date: new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'medium' }).format(
                new Date(info.builtAt),
              ),
            })}
          />
        )}
      </div>
    </main>
  );
}

function Published({
  info,
  platform,
  inApp,
  pageUrl,
  subtitle,
}: {
  readonly info: ApkInfo;
  readonly platform: 'android' | 'ios' | 'desktop';
  readonly inApp: boolean;
  readonly pageUrl: string;
  readonly subtitle: string;
}) {
  const { t } = useI18n();
  const showButton = platform === 'android' && !inApp;
  return (
    <>
      <p className="text-sm text-text-secondary">{subtitle}</p>

      {platform === 'android' && inApp && (
        <section className={cardClass} aria-labelledby="dl-inapp">
          <h2 id="dl-inapp" className={headingClass}>
            {t('download.inapp.title')}
          </h2>
          <p className="text-sm text-text-secondary">{t('download.inapp.body')}</p>
          <CopyValue label={t('download.inapp.copy')} value={pageUrl} />
        </section>
      )}

      {showButton && (
        <a
          href={apkPath(info)}
          download
          className="tap-area flex w-full items-center justify-center rounded-field bg-accent px-5 py-3 text-base font-semibold text-accent-contrast hover:bg-accent-strong"
        >
          {t('download.cta')}
        </a>
      )}

      {platform === 'desktop' && (
        <section
          className={`${cardClass} flex flex-col items-center text-center`}
          aria-labelledby="dl-desktop"
        >
          <h2 id="dl-desktop" className={headingClass}>
            {t('download.desktop.title')}
          </h2>
          <QrCode value={pageUrl} label={t('download.desktop.qrLabel', { url: pageUrl })} />
          <p className="text-sm text-text-secondary">{t('download.desktop.body', { url: pageUrl })}</p>
          <a
            href={apkPath(info)}
            download
            className="tap-area text-sm font-medium text-text-secondary underline underline-offset-2"
          >
            {t('download.desktop.apkLink')}
          </a>
        </section>
      )}

      {platform === 'ios' && (
        <section className={cardClass} aria-labelledby="dl-ios">
          <h2 id="dl-ios" className={headingClass}>
            {t('download.ios.title')}
          </h2>
          <p className="text-sm text-text-secondary">{t('download.ios.body')}</p>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-text-secondary">
            <li>{t('download.ios.step1')}</li>
            <li>{t('download.ios.step2')}</li>
            <li>{t('download.ios.step3')}</li>
          </ol>
        </section>
      )}

      {platform !== 'ios' && (
        <section
          role="note"
          className="space-y-2 rounded-panel border border-hairline bg-accent-soft p-5"
          aria-labelledby="dl-warn"
        >
          <h2 id="dl-warn" className="text-base font-semibold text-text-primary">
            {t('download.warn.title')}
          </h2>
          <p className="text-sm text-text-primary">{t('download.warn.body')}</p>
          <p className="text-sm text-text-primary">{t('download.warn.playProtect')}</p>
        </section>
      )}

      {platform !== 'ios' && (
        <section className={cardClass} aria-labelledby="dl-steps">
          <h2 id="dl-steps" className={headingClass}>
            {t('download.steps.title')}
          </h2>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-text-secondary">
            <li>{t('download.step1')}</li>
            <li>{t('download.step2')}</li>
            <li>{t('download.step3')}</li>
            <li>{t('download.step4')}</li>
          </ol>
        </section>
      )}

      <section className={cardClass} aria-labelledby="dl-verify">
        <h2 id="dl-verify" className={headingClass}>
          {t('download.verify.title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('download.verify.hint')}</p>
        <CopyValue label={t('download.verify.sha')} value={info.sha256} />
        <CopyValue label={t('download.verify.cert')} value={info.certSha256} />
      </section>

      <p className="text-sm text-text-secondary">{t('download.updates')}</p>
    </>
  );
}
