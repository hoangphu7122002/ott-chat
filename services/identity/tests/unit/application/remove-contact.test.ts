import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { addContact } from '@identity/application/add-contact.js';
import { removeContact } from '@identity/application/remove-contact.js';
import { FakeContactRepository } from '@identity/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

describe('removeContact', () => {
  it('removes a previously added contact from the list', async () => {
    const contacts = new FakeContactRepository();
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });

    const result = await removeContact({ contacts }, { ownerId: 'user-1', contactId: 'user-2' });
    expect(isOk(result)).toBe(true);

    // Soft delete (NFR-10): the repository still holds the edge, but marked deleted.
    // `listContacts` (a separate use case) is what filters it out of a read.
    const list = await contacts.list('user-1');
    expect(isOk(list)).toBe(true);
    if (isOk(list)) {
      expect(list.value).toHaveLength(1);
      expect(list.value[0]?.deletedAt).not.toBeNull();
    }
  });

  it('is a no-op success when the contact was never added', async () => {
    const contacts = new FakeContactRepository();
    const result = await removeContact({ contacts }, { ownerId: 'user-1', contactId: 'user-2' });
    expect(isOk(result)).toBe(true);
  });
});
