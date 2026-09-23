/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ContactDto {
  readonly contactId: string;
  readonly createdAt: string;
}

/** `POST /contacts`. */
export interface AddContactRequest {
  readonly contactId: string;
}

export interface AddContactResponse {
  readonly contactId: string;
}
