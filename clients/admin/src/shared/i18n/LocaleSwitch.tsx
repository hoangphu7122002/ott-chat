import { useI18n } from './I18nProvider';
import { LOCALES } from './locale';
import type { Locale } from './locale';

/** Both labels are endonyms, so they are never translated. */
const LANGUAGE_LABEL = {
  vi: 'settings.languageVi',
  en: 'settings.languageEn',
} as const satisfies Record<Locale, 'settings.languageVi' | 'settings.languageEn'>;

/** Two-button segmented language switch (same control as clients/web's). */
export function LocaleSwitch() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t('settings.language')}
      className="inline-flex shrink-0 rounded-field bg-surface-hover p-1"
    >
      {LOCALES.map((candidate) => {
        const active = candidate === locale;
        return (
          <button
            key={candidate}
            type="button"
            lang={candidate}
            aria-pressed={active}
            onClick={() => setLocale(candidate)}
            className={`flex items-center justify-center rounded-field px-2 py-1 text-sm font-semibold transition-colors pointer-coarse:min-h-tap pointer-coarse:min-w-tap sm:px-3 ${
              active
                ? 'bg-panel-bg text-text-primary shadow-panel'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {t(LANGUAGE_LABEL[candidate])}
          </button>
        );
      })}
    </div>
  );
}
