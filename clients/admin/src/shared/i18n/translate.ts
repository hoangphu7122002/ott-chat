import type { MessageKey } from './en';

/** What `t('greeting', { name })` may substitute. Nothing else is accepted. */
export type Vars = Readonly<Record<string, string | number>>;

export type Catalogue = Readonly<Record<MessageKey, string>>;

/**
 * `{name}` and nothing more — no eval, no format specifiers (same rule as
 * clients/web's `translate.ts`). A placeholder with no variable is left visible
 * rather than blanked: a `{count}` on screen is a bug report.
 */
export function interpolate(template: string, vars?: Vars): string {
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (whole: string, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole,
  );
}

export function translate(catalogue: Catalogue, key: MessageKey, vars?: Vars): string {
  return interpolate(catalogue[key], vars);
}
