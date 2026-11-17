import type { ReactNode } from 'react';

/**
 * The card-of-rows that contacts and the friend-request inbox each declared as
 * `cardClass` / `rowClass` / `sectionTitleClass` constants. One definition, so a
 * change to the radius or the divider lands on every list at once.
 */

/** For a router `<Link>` that has to look like a {@link Card} and cannot be a `<div>`. */
export const cardClass = 'overflow-hidden rounded-panel border border-hairline bg-panel-bg';

interface WithChildren {
  readonly className?: string;
  readonly children: ReactNode;
}

/** A rounded, hairline-bordered surface. */
export function Card({ className = '', children }: WithChildren) {
  return <div className={`${cardClass} ${className}`.trim()}>{children}</div>;
}

/** A `<ul>` drawn as a {@link Card}, with a hairline between rows. */
export function CardList({ className = '', children }: WithChildren) {
  return (
    <ul
      className={`divide-y divide-hairline overflow-hidden rounded-panel border border-hairline bg-panel-bg ${className}`}
    >
      {children}
    </ul>
  );
}

/** One row of a {@link CardList}: avatar, name, actions. */
export function ListRow({ children }: { readonly children: ReactNode }) {
  return <li className="flex min-h-16 min-w-0 items-center gap-3 px-4 py-2">{children}</li>;
}

/** The small uppercase caption above a list. Pass `as="h2"` for a real section heading. */
export function SectionTitle({
  as: Tag = 'span',
  id,
  children,
}: {
  readonly as?: 'span' | 'h2';
  readonly id?: string;
  readonly children: ReactNode;
}) {
  return (
    <Tag id={id} className="block px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
      {children}
    </Tag>
  );
}
