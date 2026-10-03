import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { en } from './en';
import type { MessageKey } from './en';
import { vi } from './vi';
import {
  browserLanguages,
  HTML_LANG,
  INTL_LOCALE,
  readStoredLocale,
  resolveInitialLocale,
  storeLocale,
} from './locale';
import type { Locale } from './locale';
import { translate } from './translate';
import type { Catalogue, Vars } from './translate';

const CATALOGUES: Readonly<Record<Locale, Catalogue>> = { en, vi };

export interface I18n {
  readonly locale: Locale;
  /** Switches language in place: React state, no reload, no route change. */
  readonly setLocale: (locale: Locale) => void;
  /** `t('composer.send')`, or `t('thread.greet', { name })`. */
  readonly t: (key: MessageKey, vars?: Vars) => string;
  /** `Intl.NumberFormat` at the active locale: `128,473` / `128.473`. */
  readonly formatNumber: (value: number) => string;
  /** `Intl.DateTimeFormat` at the active locale, date and time, in the viewer's time zone. */
  readonly formatDateTime: (iso: string) => string;
}

const I18nContext = createContext<I18n | null>(null);

export interface I18nProviderProps {
  readonly children: ReactNode;
  /** Only for tests and stories. Real renders resolve it — see `locale.ts`. */
  readonly initialLocale?: Locale;
}

/**
 * The provider (T22).
 *
 * Mounted at the very top of `App.tsx`, above the auth decision, so the
 * sign-in screen is in the same language as everything behind it.
 *
 * Switching is `useState` and nothing else. No reload, no router navigation, no
 * query invalidation: the thread you are reading, its scroll position and every
 * cached query survive the switch, because none of them is keyed on the
 * language. That is the whole reason the catalogue is a plain object read at
 * render time rather than a module swapped at load time.
 */
export function I18nProvider({ children, initialLocale }: I18nProviderProps) {
  const [locale, setLocaleState] = useState<Locale>(
    () => initialLocale ?? resolveInitialLocale(readStoredLocale(), browserLanguages()),
  );

  // Before paint, so a screen reader never announces one word in the wrong
  // language and `--leading-vn` is never applied against the wrong `lang`.
  useLayoutEffect(() => {
    document.documentElement.lang = HTML_LANG[locale];
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    storeLocale(next);
    setLocaleState(next);
  }, []);

  const value = useMemo<I18n>(() => {
    const catalogue = CATALOGUES[locale];
    const numbers = new Intl.NumberFormat(INTL_LOCALE[locale]);
    const dates = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'medium', timeStyle: 'short' });
    return {
      locale,
      setLocale,
      t: (key, vars) => translate(catalogue, key, vars),
      formatNumber: (n) => numbers.format(n),
      formatDateTime: (iso) => {
        const date = new Date(iso);
        return Number.isNaN(date.getTime()) ? iso : dates.format(date);
      },
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Throws rather than falling back to English when there is no provider. A
 * fallback here would be the same rot `vi.ts`'s type exists to prevent, one
 * level up: a subtree rendered outside the provider would quietly be English
 * forever and nothing would say so.
 */
export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (value === null) throw new Error('useI18n() outside <I18nProvider>');
  return value;
}
