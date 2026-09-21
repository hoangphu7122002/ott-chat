import type { AppError, Result } from '@ott/kernel';
import type { ContactRepository } from './ports.js';

export interface RemoveContactInput {
  readonly ownerId: string;
  readonly contactId: string;
}

/** FR-1.6: remove a contact. Removing one that was never added is a no-op success. */
export const removeContact = async (
  ports: { contacts: ContactRepository },
  input: RemoveContactInput,
): Promise<Result<void, AppError>> => ports.contacts.remove(input.ownerId, input.contactId);
