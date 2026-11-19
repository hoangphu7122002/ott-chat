import type { RoleName } from './role.js';

/** One live grant of one role (D-161). */
export interface RoleGrant {
  readonly role: RoleName;
  readonly since: Date;
  /** Email of who granted it; `null` for an operator (migration, script, seed). */
  readonly grantedByEmail: string | null;
}

/**
 * One person holding at least one management role, as the admin app lists
 * them (D-154, D-161). Read model; never built from a request.
 */
export interface AdminEntry {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  /** Every live grant, oldest first. Never empty. */
  readonly roles: readonly RoleGrant[];
  /** When their earliest live grant began. */
  readonly since: Date;
  /** Who made that earliest grant; `null` for an operator. */
  readonly grantedByEmail: string | null;
}

/** What a grant did: a new grant, or nothing because they already held the role. */
export interface AdminGrant {
  readonly admin: AdminEntry;
  readonly alreadyAdmin: boolean;
}

/** Builds an entry from its grants, oldest first. `null` when there are none. */
export const toAdminEntry = (
  person: { readonly userId: string; readonly email: string; readonly displayName: string },
  grants: readonly RoleGrant[],
): AdminEntry | null => {
  const sorted = [...grants].sort((a, b) => a.since.getTime() - b.since.getTime());
  const first = sorted[0];
  if (first === undefined) return null;
  return { ...person, roles: sorted, since: first.since, grantedByEmail: first.grantedByEmail };
};
