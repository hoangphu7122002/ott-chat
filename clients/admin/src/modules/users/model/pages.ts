import type { AdminUserActivityDto, AdminUserActivityPageDto } from '@analytics/contract/api/statistics';

/**
 * Joins the pages loaded so far into one list, keeping the first occurrence of a
 * user. A keyset cursor does not repeat rows, but a refetch of an earlier page
 * while a later one is loading can; a duplicate row would also be a duplicate
 * React key.
 */
export function flattenPages(pages: readonly AdminUserActivityPageDto[]): readonly AdminUserActivityDto[] {
  const seen = new Set<string>();
  const rows: AdminUserActivityDto[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.userId)) continue;
      seen.add(item.userId);
      rows.push(item);
    }
  }
  return rows;
}

/** A user with no display name still gets a row label: the email stands in. */
export function userLabel(user: Pick<AdminUserActivityDto, 'displayName' | 'email'>): string {
  const name = user.displayName.trim();
  return name.length > 0 ? name : user.email;
}
