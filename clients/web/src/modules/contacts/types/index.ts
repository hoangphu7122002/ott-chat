/**
 * Re-exported, never redeclared (AGENTS rule 14, ADR-007 §4): a hand-written copy of
 * the response shape is a second definition of the contract, free to drift silently
 * until the mock meets the real service.
 */
export type { ContactDto, AddContactRequest, AddContactResponse } from '@identity/contract/api/contact';
export type { UserSearchResultDto } from '@identity/contract/api/user-search';
