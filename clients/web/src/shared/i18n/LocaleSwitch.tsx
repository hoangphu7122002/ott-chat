import { useI18n } from './I18nProvider';
import { LOCALES } from './locale';
import type { Locale } from './locale';

/** The label for each language is its **endonym**, so it is never translated. */
const LANGUAGE_LABEL = {
  vi: 'settings.languageVi',
  en: 'settings.languageEn',
} as const satisfies Record<Locale, 'settings.languageVi' | 'settings.languageEn'>;

/**
 * The language switch (T22 part 2).
 *
 * **Lives on `/profile`**, which is the only screen in this app that is about
 * *you* rather than about a conversation, and is already where Sign out is. A
 * language is a preference, not a per-conversation setting, so putting it in
 * the thread's chrome would have been a control that is on screen a hundred
 * times a day and used twice.
 *
 * A two-button segmented control rather than a `<select>`: there are exactly
 * two choices, both are always available, and a native select on iOS opens a
 * full-height wheel for a binary decision. `aria-pressed` carries which one is
 * on, so the group reads as "Language, Tiếng Việt, pressed".
 *
 * Both labels are endonyms — `Tiếng Việt` and `English` — and are the same in
 * both catalogues. Someone looking for their own language looks for its own
 * name; and it is what lets one e2e selector find this control whichever
 * language the app happens to be in.
 */
export interface LocaleSwitchProps {
  /**
   * The id of a visible label to take the group's accessible name from. Without
   * it the group names itself, which is right when it stands alone and wrong
   * beside a visible *Language* label — a screen reader would read the word
   * twice. `aria-labelledby` over a second `aria-label` so there is one string
   * on screen and one in the accessibility tree, and they cannot disagree.
   */
  readonly labelledBy?: string;
}

export function LocaleSwitch({ labelledBy }: LocaleSwitchProps) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      role="group"
      {...(labelledBy === undefined
        ? { 'aria-label': t('settings.language') }
        : { 'aria-labelledby': labelledBy })}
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
            className={`tap-target flex items-center justify-center rounded-field px-3 text-sm font-semibold transition-colors ${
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
