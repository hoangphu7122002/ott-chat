import { useEffect, useId, useRef, useState } from 'react';
import {
  canInstallToHomeScreen,
  dismissIosInstall,
  isIosInstallDismissed,
} from '@web/shared/model/ios-install';
import type { InstallEnvironment } from '@web/shared/model/ios-install';
import type { KeyValueStorage } from '@web/shared/model/open-in-app';
import { useI18n } from '@web/shared/i18n';
import { isNativeApp } from '@web/shared/platform';
import { buttonClass } from '@web/shared/ui/Button';

function localStorageOrNull(): KeyValueStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** What this document is running in, read once per render of the guide. */
function readInstallEnvironment(): InstallEnvironment {
  let standalone = false;
  try {
    standalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    /* no matchMedia: treat as a tab */
  }
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone,
    native: isNativeApp(),
  };
}

const ICON = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** Safari's Share button: a box with an arrow leaving the top. */
function ShareGlyph({ className }: { readonly className?: string }) {
  return (
    <svg {...ICON} className={className}>
      <path d="M12 15V4M8.5 7.5 12 4l3.5 3.5M7 10H6a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 18 10h-1" />
    </svg>
  );
}

/** The "Add to Home Screen" row's icon: a rounded square with a plus. */
function AddToHomeGlyph({ className }: { readonly className?: string }) {
  return (
    <svg {...ICON} className={className}>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}

/** A miniature of the iOS control each step points at, so the step can be matched by eye. */
function StepMock({ step, label }: { readonly step: 1 | 2 | 3; readonly label: string }) {
  if (step === 1) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex size-12 shrink-0 items-center justify-center rounded-field bg-surface-hover text-accent"
      >
        <ShareGlyph className="size-6" />
      </span>
    );
  }
  if (step === 2) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-12 min-w-0 shrink-0 items-center gap-2 rounded-field bg-surface-hover px-3 text-xs font-medium text-text-primary"
      >
        <span className="max-w-32 truncate">{label}</span>
        <AddToHomeGlyph className="size-5 shrink-0" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-12 shrink-0 items-center rounded-field bg-surface-hover px-4 text-sm font-semibold text-accent"
    >
      {label}
    </span>
  );
}

/**
 * The three steps, a native `<dialog>` opened with `showModal()` (same contract as
 * `ConfirmDialog`: mounting it opens it, unmounting closes it). Bottom-anchored on a
 * phone and padded past the home indicator.
 */
function InstallSheet({ onClose }: { readonly onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (!element.open) {
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    }
    const closed = () => onCloseRef.current();
    element.addEventListener('close', closed);
    return () => {
      element.removeEventListener('close', closed);
      if (element.open) element.close();
    };
  }, []);

  const steps = [
    { step: 1, text: t('iosInstall.step1'), label: t('iosInstall.share') },
    { step: 2, text: t('iosInstall.step2'), label: t('iosInstall.addToHome') },
    { step: 3, text: t('iosInstall.step3'), label: t('iosInstall.add') },
  ] as const;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-panel bg-panel-bg p-0 text-text-primary backdrop:bg-black/40 panes:m-auto panes:max-w-md panes:rounded-panel"
    >
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <h2 id={titleId} className="text-lg font-semibold">
          {t('iosInstall.sheet.title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('iosInstall.sheet.intro')}</p>
        <ul className="list-inside list-disc space-y-1 text-sm text-text-secondary">
          <li>{t('iosInstall.benefit.fullscreen')}</li>
          <li>{t('iosInstall.benefit.icon')}</li>
          <li>{t('iosInstall.benefit.notifications')}</li>
        </ul>
        <ol className="space-y-3">
          {steps.map(({ step, text, label }) => (
            <li key={step} className="flex items-center gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-pill bg-accent text-xs font-semibold text-accent-contrast">
                {step}
              </span>
              <span className="min-w-0 flex-1 text-sm">{text}</span>
              <StepMock step={step} label={label} />
            </li>
          ))}
        </ol>
        <p className="text-xs text-text-muted">{t('iosInstall.signInNote')}</p>
        <button type="button" onClick={onClose} className={`${buttonClass('primary', 'lg')} w-full`}>
          {t('iosInstall.close')}
        </button>
      </div>
    </dialog>
  );
}

/**
 * A slim strip for iPhone Safari in a tab: "Add ott chat to your Home Screen", a way to
 * see how, and a way to say not now. Nothing renders on Android, desktop, iPhone Chrome,
 * the installed Home Screen app or the native shell (`canInstallToHomeScreen`). A dismissal
 * is remembered for two weeks (`IOS_INSTALL_RESHOW_MS`); the Settings row stays.
 */
export function IosInstallBanner() {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(() => isIosInstallDismissed(localStorageOrNull(), Date.now()));
  const [open, setOpen] = useState(false);
  if (dismissed || !canInstallToHomeScreen(readInstallEnvironment())) return null;
  return (
    <>
      <div
        role="region"
        aria-label={t('iosInstall.banner.text')}
        className="flex shrink-0 items-center gap-2 border-b border-hairline bg-accent-soft px-3 py-1.5 text-sm"
      >
        <ShareGlyph className="size-5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate font-medium text-text-primary">
          {t('iosInstall.banner.text')}
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="tap-area shrink-0 font-semibold text-accent-fg underline underline-offset-2"
        >
          {t('iosInstall.banner.how')}
        </button>
        <button
          type="button"
          onClick={() => {
            dismissIosInstall(localStorageOrNull(), Date.now());
            setDismissed(true);
          }}
          className="tap-area shrink-0 text-text-secondary hover:text-text-primary"
        >
          {t('iosInstall.banner.dismiss')}
        </button>
      </div>
      {open && <InstallSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** The Settings row: always there where the guide applies, whatever was dismissed. */
export function IosInstallRow({ className }: { readonly className: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!canInstallToHomeScreen(readInstallEnvironment())) return null;
  return (
    <div className={className}>
      <div className="min-w-0">
        <span className="block text-sm font-medium text-text-primary">{t('iosInstall.row.title')}</span>
        <span className="block text-sm text-text-secondary">{t('iosInstall.row.hint')}</span>
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="tap-target inline-flex items-center justify-center rounded-field border border-hairline px-4 text-sm font-medium text-text-primary hover:bg-accent-soft"
      >
        {t('iosInstall.row.action')}
      </button>
      {open && <InstallSheet onClose={() => setOpen(false)} />}
    </div>
  );
}
