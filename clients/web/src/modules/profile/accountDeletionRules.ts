/**
 * The client-side rules of deleting your own account (FR-1.10). Pure: the typed
 * email gate and the mapping of a refusal to words. The server re-checks both
 * (a wrong email is 400, an admin account 409); these exist so the confirm
 * button says "not yet" before a request is spent.
 */

/** Longest reason the dialog accepts. */
export const DELETION_REASON_MAX = 500;

/** The confirm button enables only when the typed email equals the account's — trimmed, case-insensitive. */
export function canConfirmDeletion(typed: string, email: string): boolean {
  const expected = email.trim().toLowerCase();
  return expected.length > 0 && typed.trim().toLowerCase() === expected;
}

/** The request body: email as typed (trimmed), reason only when it says something, capped. */
export function buildDeletionRequest(
  typed: string,
  reason: string,
): { readonly confirmEmail: string; readonly reason?: string } {
  const trimmed = reason.trim().slice(0, DELETION_REASON_MAX);
  return trimmed.length === 0
    ? { confirmEmail: typed.trim() }
    : { confirmEmail: typed.trim(), reason: trimmed };
}

export type DeletionErrorKind = 'wrongEmail' | 'adminAccount' | 'generic';

/** 400 → the email was wrong, 409 → an admin account, which is not deleted from here. */
export function classifyDeletionError(status: number | undefined): DeletionErrorKind {
  if (status === 400) return 'wrongEmail';
  if (status === 409) return 'adminAccount';
  return 'generic';
}
