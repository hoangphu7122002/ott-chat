/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ContactDto {
  readonly contactId: string;
  /**
   * FR-1.6: the person, not just the id. Without it a contact list can only
   * print `contactId`, a UUID — while the *search* results beside it carry
   * `displayName` and read correctly, so one screen was right in one half and
   * wrong in the other (T19/D3).
   *
   * `null` when their profile no longer exists. Identity's own soft delete is
   * what that means here: a contact list is a roster of people you can still
   * reach, not a record of who once existed, so a deleted account reads as
   * nameless rather than as its old name. (Chat's cross-schema read of the
   * same table deliberately does the opposite — see
   * `services/chat/.../external-tables.ts` — because a message that was
   * already sent must keep the name it was sent under.)
   */
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
  readonly createdAt: string;
}

/** `POST /contacts`. */
export interface AddContactRequest {
  readonly contactId: string;
}

export interface AddContactResponse {
  readonly contactId: string;
}
