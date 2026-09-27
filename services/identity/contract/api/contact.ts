/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ContactDto {
  readonly contactId: string;
  readonly createdAt: string;

  /**
   * The saved contact's name, joined from `identity.profiles` in the same
   * statement (T10). Without it a contact list can only print `contactId`, a
   * UUID — while the *search* results beside it carry `displayName` and read
   * correctly, so one screen is right in one half and wrong in the other.
   *
   * Same type and same meaning as `UserSearchResultDto.displayName`, except
   * nullable: `null` when no profile row exists for the id. A **soft-deleted**
   * profile still resolves and still carries its name — the soft delete is what
   * keeps the reference resolvable (AGENTS rule 6, NFR-10).
   */
  readonly displayName: string | null;
}

/** `POST /contacts`. */
export interface AddContactRequest {
  readonly contactId: string;
}

export interface AddContactResponse {
  readonly contactId: string;
}
