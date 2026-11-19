import type { AdminEntryDto, AdminMeDto, AdminRole, RoleAuditEntryDto } from '@identity/contract/api/admin';
import type { ApiError } from '@admin/api/errors';
import { can, isValidAdminEmail } from '@admin/modules/auth/model/access';

/**
 * The Administrators page's rules (D-154, D-161), pure. The server decides
 * everything that matters; these only decide what the page offers and which
 * sentence it says. Permissions, never role names, decide what is offered.
 */

/** Why a row offers no Edit / Remove; `null` when it does. */
export type RowBlock = 'noPermission' | 'superadmin' | 'self';

/** Holds the role no endpoint can touch. */
export function isSuperadminEntry(entry: Pick<AdminEntryDto, 'roles'>): boolean {
  return entry.roles.some((grant) => grant.role === 'superadmin');
}

/**
 * Edit and Remove need `roles.manage`; a superadmin is never changed, by anyone;
 * nobody changes their own roles. The same order the server checks in.
 */
export function rowBlock(
  entry: Pick<AdminEntryDto, 'userId' | 'roles'>,
  me: Pick<AdminMeDto, 'userId' | 'permissions'>,
): RowBlock | null {
  if (!can(me, 'roles.manage')) return 'noPermission';
  if (isSuperadminEntry(entry)) return 'superadmin';
  if (entry.userId === me.userId) return 'self';
  return null;
}

/** The roles the Edit dialog offers: what `/admin/me` says the caller may grant (never superadmin). */
export function editableRoles(me: Pick<AdminMeDto, 'manageableRoles'>): readonly AdminRole[] {
  return me.manageableRoles.filter((role) => role !== 'superadmin');
}

/** The roles to send for an edit: the chosen manageable ones, in a stable order. */
export function nextRoles(
  chosen: ReadonlySet<AdminRole>,
  me: Pick<AdminMeDto, 'manageableRoles'>,
): AdminRole[] {
  return editableRoles(me).filter((role) => chosen.has(role));
}

/** Whether the edit changes anything, so Save can be disabled when it does not. */
export function rolesChanged(
  entry: Pick<AdminEntryDto, 'roles'>,
  next: readonly AdminRole[],
  me: Pick<AdminMeDto, 'manageableRoles'>,
): boolean {
  const held = new Set(entry.roles.map((grant) => grant.role));
  return editableRoles(me).some((role) => held.has(role) !== next.includes(role));
}

/** The name an admin is known by: the display name, else the email. */
export function adminLabel(entry: Pick<AdminEntryDto, 'displayName' | 'email'>): string {
  const name = entry.displayName.trim();
  return name.length > 0 ? name : entry.email;
}

/** The search box: name, email or role, case- and accent-insensitive. */
export function filterAdmins<T extends Pick<AdminEntryDto, 'displayName' | 'email' | 'roles'>>(
  admins: readonly T[],
  query: string,
): T[] {
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  const needle = fold(query.trim());
  if (needle.length === 0) return [...admins];
  return admins.filter((admin) =>
    [admin.displayName, admin.email, ...admin.roles.map((grant) => grant.role)].some((text) =>
      fold(text).includes(needle),
    ),
  );
}

export type GrantFormError = 'invalid';

/** What to check before asking the server: only that the text is an address. */
export function validateGrantEmail(raw: string): { email: string } | { error: GrantFormError } {
  const email = raw.trim().toLowerCase();
  return isValidAdminEmail(email) ? { email } : { error: 'invalid' };
}

export type GrantErrorKind = 'invalid' | 'noAccount' | 'superadmin' | 'forbidden' | 'rateLimited' | 'generic';

/**
 * 400 → not an address; 404 → no account has it (none is created); 409
 * SUPERADMIN_PROTECTED → that account is a superadmin; 403 → not allowed;
 * 429 → too many changes. "Already an admin" is a 200, said as a notice.
 */
export function classifyGrantError(error: ApiError): GrantErrorKind {
  switch (error.status) {
    case 400:
      return 'invalid';
    case 404:
      return 'noAccount';
    case 409:
      return error.reason === 'SUPERADMIN_PROTECTED' ? 'superadmin' : 'generic';
    case 403:
      return 'forbidden';
    case 429:
      return 'rateLimited';
    default:
      return 'generic';
  }
}

export type ChangeErrorKind = 'superadmin' | 'self' | 'notFound' | 'forbidden' | 'rateLimited' | 'generic';

/** A refused Remove or Edit: why, in the words the page uses. */
export function classifyChangeError(error: ApiError): ChangeErrorKind {
  if (error.reason === 'SUPERADMIN_PROTECTED') return 'superadmin';
  if (error.reason === 'SELF') return 'self';
  switch (error.status) {
    case 404:
      return 'notFound';
    case 403:
      return 'forbidden';
    case 429:
      return 'rateLimited';
    default:
      return 'generic';
  }
}

/** The role audit view's one line per row: who did what to whom. */
export type AuditKind = 'granted' | 'revoked' | 'refused';

export function auditKind(entry: Pick<RoleAuditEntryDto, 'action'>): AuditKind {
  switch (entry.action) {
    case 'grant':
    case 'grant_role':
      return 'granted';
    case 'revoke':
    case 'revoke_role':
      return 'revoked';
    case 'refused':
      return 'refused';
  }
}

/** The role a row is about; D-154's rows predate roles and were always `admin`. */
export function auditRole(entry: Pick<RoleAuditEntryDto, 'action' | 'role'>): string {
  return entry.role ?? (entry.action === 'grant' || entry.action === 'revoke' ? 'admin' : '');
}

/** The operator (bootstrap, D-161) has no account: the nil actor. */
export const OPERATOR_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Keyset pages, newest first. The stack holds the cursor of every page shown so
 * far, so "Newer" goes back without the server knowing a backward cursor.
 */
export interface AuditPager {
  readonly cursors: readonly (string | null)[];
}

export const firstAuditPage: AuditPager = { cursors: [null] };

export function currentCursor(pager: AuditPager): string | null {
  return pager.cursors[pager.cursors.length - 1] ?? null;
}

export function olderPage(pager: AuditPager, nextCursor: string | null): AuditPager {
  return nextCursor === null ? pager : { cursors: [...pager.cursors, nextCursor] };
}

export function newerPage(pager: AuditPager): AuditPager {
  return pager.cursors.length <= 1 ? pager : { cursors: pager.cursors.slice(0, -1) };
}
