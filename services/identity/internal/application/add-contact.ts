import { err, invalid, type AppError, type Result } from '@ott/kernel';
import type { Clock, ContactRepository } from './ports.js';

export interface AddContactInput {
  readonly ownerId: string;
  readonly contactId: string;
}

/**
 * FR-1.6: add a contact. Adding yourself is invalid; adding the same
 * contact twice is idempotent, not an error (contract of `ContactRepository.add`).
 */
export const addContact = async (
  ports: { contacts: ContactRepository; clock: Clock },
  input: AddContactInput,
): Promise<Result<void, AppError>> => {
  if (input.ownerId === input.contactId) {
    return err(invalid('cannot add yourself as a contact'));
  }

  return ports.contacts.add(input.ownerId, input.contactId, ports.clock.now());
};
