/**
 * Alphabetical grouping for the contact list: "A", "B" … then "#" for names that
 * do not start with a letter (or no name at all). A pure function — no React, no
 * locale lookups — so the headers and the order are one five-line test.
 *
 * The letter is the first character with its accents taken off, so "Ân", "An"
 * and "Ấn" sit together under A. Vietnamese `đ` has no decomposition, so it is
 * mapped by hand: it is its own letter in the alphabet but a person scanning for
 * "Đức" looks under D.
 */

/** Where a name goes when it has no letter to be filed under. */
export const OTHER_GROUP = '#';

export interface ContactGroup<T> {
  readonly letter: string;
  readonly items: readonly T[];
}

/** A–Z, or Z–A. The "#" group stays last either way: it is "everything else", not a letter. */
export type SortDirection = 'asc' | 'desc';

/**
 * A name as a search or a sort sees it: lower case, accents off, `đ` as `d`.
 * "Đức", "duc" and "DỨC" are one word to someone typing.
 */
export function foldName(name: string): string {
  return name
    .trim()
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

export function initialOf(name: string | null): string {
  if (name === null) return OTHER_GROUP;
  const first = foldName(name).charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : OTHER_GROUP;
}

export function groupByInitial<T>(
  items: readonly T[],
  nameOf: (item: T) => string | null,
  locale: string,
  direction: SortDirection = 'asc',
): readonly ContactGroup<T>[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base' });
  const sign = direction === 'asc' ? 1 : -1;
  // Unnamed people sort last inside "#": they have nothing to be ordered by.
  const byName = (a: T, b: T) => {
    const left = nameOf(a);
    const right = nameOf(b);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    return sign * collator.compare(left, right);
  };
  const buckets = new Map<string, T[]>();
  for (const item of [...items].sort(byName)) {
    const letter = initialOf(nameOf(item));
    const bucket = buckets.get(letter);
    if (bucket === undefined) buckets.set(letter, [item]);
    else bucket.push(item);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => (a === OTHER_GROUP ? 1 : b === OTHER_GROUP ? -1 : sign * a.localeCompare(b, 'en')))
    .map(([letter, group]) => ({ letter, items: group }));
}
