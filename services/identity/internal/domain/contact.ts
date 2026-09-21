/**
 * A directed "owner has contact" edge. Soft-deleted rather than removed
 * (NFR-10): every read path must check `deletedAt` before listing it.
 */
export interface Contact {
  readonly ownerId: string;
  readonly contactId: string;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
}

export const isDeleted = (contact: Contact): boolean => contact.deletedAt !== null;
