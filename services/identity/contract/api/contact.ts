/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ContactDto {
  readonly contactId: string;
  /** FR-1.6: the person, not just the id. `null` when their profile no longer exists. */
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
