import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { addContact } from '../../../internal/application/add-contact.js';
import { removeContact } from '../../../internal/application/remove-contact.js';
import { listContacts } from '../../../internal/application/list-contacts.js';
import { FakeContactRepository } from '../fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

describe('listContacts', () => {
  it('lists every active contact', async () => {
    const contacts = new FakeContactRepository();
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-3' });

    const result = await listContacts({ contacts }, { ownerId: 'user-1' });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.map((c) => c.contactId).sort()).toEqual(['user-2', 'user-3']);
    }
  });

  it('excludes a removed (soft-deleted) contact', async () => {
    const contacts = new FakeContactRepository();
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    await removeContact({ contacts }, { ownerId: 'user-1', contactId: 'user-2' });

    const result = await listContacts({ contacts }, { ownerId: 'user-1' });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toHaveLength(0);
  });
});
