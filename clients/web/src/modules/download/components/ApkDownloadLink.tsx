import { DOWNLOAD_PAGE_PATH, formatBytes } from '@web/modules/download/model/apkInfo';
import { useApkInfo } from '@web/modules/download/hooks/useApkInfo';
import { isNativeApp } from '@web/shared/platform';
import { useI18n } from '@web/shared/i18n';

/**
 * "Download Android app", with the published version and size underneath. It
 * leads to the `/download` page, which is the canonical place (install steps,
 * the checksum, a QR code for a desktop visitor).
 *
 * Renders nothing — not a placeholder, not an error — in two cases: inside the
 * Capacitor app (it is already installed), and when no APK is published, so a
 * deployment that never ran `make mobile-publish-apk` shows no dead link.
 */
export function ApkDownloadLink({
  align = 'center',
  wrapperClassName,
}: {
  readonly align?: 'center' | 'start';
  /** Wraps the link in a `div` with this class, so a caller's row exists only when the link does. */
  readonly wrapperClassName?: string;
}) {
  const { t, formatNumber } = useI18n();
  const native = isNativeApp();
  const info = useApkInfo(!native);
  if (native || !info) return null;
  const link = (
    <a
      href={DOWNLOAD_PAGE_PATH}
      className={`tap-area inline-flex flex-col ${align === 'start' ? 'items-start' : 'items-center'} text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary`}
    >
      <span>{t('download.link')}</span>
      <span className="text-xs font-normal text-text-muted no-underline">
        {t('download.linkMeta', { version: info.version, size: formatBytes(info.sizeBytes, formatNumber) })}
      </span>
    </a>
  );
  return wrapperClassName === undefined ? link : <div className={wrapperClassName}>{link}</div>;
}
