import type { MessageKey } from '@admin/shared/i18n';

export interface CountText {
  readonly key: MessageKey;
  readonly vars: Readonly<Record<string, string | number>>;
}

/**
 * What the footer says about how many rows there are. The server never returns a
 * total (the lists are cursor-paged), so the honest figure is "loaded so far",
 * and `N+` while a next page exists.
 *
 * - filters hide some of the loaded rows → "{shown} / {loaded} match"
 * - otherwise "{loaded} loaded", with a "+" while more can be fetched
 */
export function describeCount(
  shown: number,
  loaded: number,
  hasMore: boolean,
  filtered: boolean,
  format: (n: number) => string,
): CountText {
  if (filtered && shown !== loaded) {
    return { key: 'table.matching', vars: { shown: format(shown), loaded: format(loaded) } };
  }
  return hasMore
    ? { key: 'table.totalMore', vars: { count: format(loaded) } }
    : { key: 'table.total', vars: { count: format(loaded) } };
}
