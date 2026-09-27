/**
 * A directed "owner has contact" edge. Soft-deleted rather than removed
 * (NFR-10): every read path must check `deletedAt` before listing it.
 */
export interface Contact {
  readonly ownerId: string;
  readonly contactId: string;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;

  /**
   * The contact's own display name, resolved from `identity.profiles` when the
   * edge is read (T10). It belongs here rather than only on the DTO because
   * "who this edge points at" is the thing a contact *is* — an edge that can
   * only say `contactId` is an edge nothing can render.
   *
   * `null` when no profile row exists for `contactId`, and on a `Contact` built
   * by a write path that never read one. A soft-deleted profile still resolves:
   * the soft delete is what keeps the reference resolvable (NFR-10).
   */
  readonly displayName: string | null;
}

export const isDeleted = (contact: Contact): boolean => contact.deletedAt !== null;
