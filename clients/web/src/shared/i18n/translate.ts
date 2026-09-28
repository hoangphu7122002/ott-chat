import type { MessageKey } from './en';

/** What `t('greeting', { name })` may substitute. Nothing else is accepted. */
export type Vars = Readonly<Record<string, string | number>>;

export type Catalogue = Readonly<Record<MessageKey, string>>;

/**
 * `{name}` and nothing more.
 *
 * No eval, no expression parsing, no format specifiers: a catalogue string is
 * data, and the moment it can express logic it is code that nobody type-checks.
 * A placeholder with no matching variable is **left as it is** rather than
 * replaced with an empty string — a visible `{count}` on screen is a bug
 * report, and a silently missing number is not.
 */
export function interpolate(template: string, vars?: Vars): string {
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (whole: string, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole,
  );
}

/**
 * The two plural forms English needs, as an explicit key pair.
 *
 * `Intl.PluralRules` is the right tool for Polish or Arabic and the wrong one
 * here: it would pull a whole CLDR category system in to choose between two
 * English strings, and it would still not answer the Vietnamese half, which has
 * **no** plural form at all. So `messages.member_one` / `messages.member_other`
 * are ordinary keys in the catalogue, `en` gives them different words, and `vi`
 * gives them the same words — which is not a fake plural, it is the truth about
 * Vietnamese written down twice because the type demands every key.
 */
/**
 * `K` is a naked type parameter on purpose: that is what makes the conditional
 * *distribute* over the union. Writing `MessageKey extends \`${infer B}_other\``
 * directly resolves the whole union at once and evaluates to `never`, which
 * type-checks and silently makes `tp()` uncallable.
 */
type PluralBaseOf<K> = K extends `${infer Base}_other`
  ? `${Base}_one` extends MessageKey
    ? Base
    : never
  : never;

export type PluralKey = PluralBaseOf<MessageKey>;

/**
 * `{count}` is always available to a plural string without the caller passing
 * it — it is the number the choice was made from, so making every call site
 * repeat it would only be a chance to pass a different one.
 */
export function pluralKey(base: PluralKey, count: number): MessageKey {
  return (count === 1 ? `${base}_one` : `${base}_other`) as MessageKey;
}

export function translate(catalogue: Catalogue, key: MessageKey, vars?: Vars): string {
  return interpolate(catalogue[key], vars);
}

/**
 * Text that is either ours to translate or the server's to quote.
 *
 * A failure reaches the screen from two places. `describeLoadFailure` and
 * friends decide, from a status code, which **sentence of ours** to show — that
 * is a key. When the server sent its own reason (tier-1 moderation's 403 says
 * *why*, FR-7.2), that text is the server's words in whatever language the
 * server chose, and inventing a translation for it would be inventing a
 * different message. So a model hands back one or the other, named, and the
 * view resolves it with `useI18n().text(...)`.
 */
export type FailureText = { readonly key: MessageKey; readonly vars?: Vars } | { readonly text: string };

export function resolveText(catalogue: Catalogue, value: FailureText): string {
  return 'key' in value ? interpolate(catalogue[value.key], value.vars) : value.text;
}
