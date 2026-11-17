import { useCallback, useState } from 'react';
import { applyTheme, readTheme, writeTheme } from '@uitheme/preference';
import type { ThemePreference } from '@uitheme/preference';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';

/**
 * The admin's theme toggle: one header button that steps System → Light → Dark.
 *
 * Three states in one tap target because the header has no room for a
 * three-segment control beside the language switch on a phone. The icon shows
 * the CURRENT choice (a monitor for "follow the system", a sun, a moon) and the
 * accessible name says it in words, so the state never rests on an icon alone.
 *
 * The choice is stored in this browser (`@uitheme/preference`, the same shape the
 * web client uses) and applied to `<html>`; the inline script in `index.html`
 * re-applies it before first paint on the next load.
 */

const ORDER: readonly ThemePreference[] = ['system', 'light', 'dark'];

const LABEL: Record<ThemePreference, MessageKey> = {
  system: 'settings.themeSystem',
  light: 'settings.themeLight',
  dark: 'settings.themeDark',
};

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function Icon({ preference }: { readonly preference: ThemePreference }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
      {preference === 'system' && <path {...common} d="M4 5h16v11H4V5Zm5 14h6m-3-3v3" />}
      {preference === 'light' && (
        <path
          {...common}
          d="M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-13v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"
        />
      )}
      {preference === 'dark' && <path {...common} d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />}
    </svg>
  );
}

export function ThemeSwitch() {
  const { t } = useI18n();
  const [preference, setPreference] = useState<ThemePreference>(() => readTheme(storage()));

  const next = useCallback(() => {
    const following = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length] ?? 'system';
    setPreference(following);
    writeTheme(storage(), following);
    applyTheme(document.documentElement, following);
  }, [preference]);

  const label = `${t('settings.theme')}: ${t(LABEL[preference])}`;

  return (
    <button
      type="button"
      onClick={next}
      aria-label={label}
      title={label}
      className="flex min-h-9 min-w-9 items-center justify-center rounded-field border border-hairline text-text-secondary hover:bg-surface-hover hover:text-text-primary pointer-coarse:min-h-tap pointer-coarse:min-w-tap"
    >
      <Icon preference={preference} />
    </button>
  );
}
