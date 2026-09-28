export { I18nProvider, useI18n } from './I18nProvider';
export type { I18n, I18nProviderProps } from './I18nProvider';
export { LocaleSwitch } from './LocaleSwitch';
export type { LocaleSwitchProps } from './LocaleSwitch';
export { en } from './en';
export type { MessageKey } from './en';
export { vi } from './vi';
export {
  browserLanguages,
  DEFAULT_LOCALE,
  HTML_LANG,
  INTL_LOCALE,
  isLocale,
  LOCALE_STORAGE_KEY,
  LOCALES,
  localeFromLanguageTag,
  readStoredLocale,
  resolveInitialLocale,
  storeLocale,
} from './locale';
export type { Locale } from './locale';
export { interpolate, pluralKey, resolveText, translate } from './translate';
export type { Catalogue, FailureText, PluralKey, Vars } from './translate';
