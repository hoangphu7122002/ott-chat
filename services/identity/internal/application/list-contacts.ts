import { isErr, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Contact } from '../domain/contact.js';
import type { ContactRepository } from './ports.js';

export interface ListContactsInput {
  readonly ownerId: string;
}

/** FR-1.6: list contacts. Soft-deleted edges (NFR-10) are filtered out here. */
export const listContacts = async (
  ports: { contacts: ContactRepository },
  input: ListContactsInput,
): Promise<Result<Contact[], AppError>> => {
  const result = await ports.contacts.list(input.ownerId);
  if (isErr(result)) return result;
  return ok(result.value.filter((contact) => !isDeleted(contact)));
};
