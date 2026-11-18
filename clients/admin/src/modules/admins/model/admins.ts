import type { AdminEntryDto } from '@identity/contract/api/admin';
import type { ApiError } from '@admin/api/errors';
import { isValidAdminEmail } from '@admin/modules/auth/model/access';

/**
 * The Administrators page's rules (D-154), pure. The server decides everything
 * that matters; these only decide what the page offers and which sentence it says.
 */

/** Why "Revoke" is not offered for a row; `null` when it is. */
export type RevokeBlock = 'self' | 'last';

/**
 * Yourself: never (the server answers 409; the page does not offer it, so
 * someone else always makes the choice). The only admin left: never either,
 * which can only be yourself, but the rule is stated so a changed list cannot
 * quietly offer it.
 */
export function revokeBlock(
  entry: Pick<AdminEntryDto, 'userId'>,
  myUserId: string,
  admins: readonly Pick<AdminEntryDto, 'userId'>[],
): RevokeBlock | null {
  if (entry.userId === myUserId) return 'self';
  if (admins.length <= 1) return 'last';
  return null;
}

/** The name an admin is known by: the display name, else the email. */
export function adminLabel(entry: Pick<AdminEntryDto, 'displayName' | 'email'>): string {
  const name = entry.displayName.trim();
  return name.length > 0 ? name : entry.email;
}

export type GrantFormError = 'invalid';

/** What to check before asking the server: only that the text is an address. */
export function validateGrantEmail(raw: string): { email: string } | { error: GrantFormError } {
  const email = raw.trim().toLowerCase();
  return isValidAdminEmail(email) ? { email } : { error: 'invalid' };
}

export type GrantErrorKind = 'invalid' | 'noAccount' | 'rateLimited' | 'generic';

/** 400 → not an address; 404 → no account has it (none is created); 429 → too many changes. */
export function classifyGrantError(error: ApiError): GrantErrorKind {
  switch (error.status) {
    case 400:
      return 'invalid';
    case 404:
      return 'noAccount';
    case 429:
      return 'rateLimited';
    default:
      return 'generic';
  }
}

export type RevokeErrorKind = 'conflict' | 'notFound' | 'rateLimited' | 'generic';

/** 409 → yourself or the last admin; 404 → they are no longer an admin; 429 → too many changes. */
export function classifyRevokeError(error: ApiError): RevokeErrorKind {
  switch (error.status) {
    case 409:
      return 'conflict';
    case 404:
      return 'notFound';
    case 429:
      return 'rateLimited';
    default:
      return 'generic';
  }
}
