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

    // The observable contract: the edge is gone from a read. It is a *soft*
    // delete (NFR-10) — the row survives with `deleted_at` set — but that is a
    // storage fact, and the only honest place to assert it is against the real
    // table: `tests/integration/contact-repository.test.ts`, "soft-deletes the
    // edge rather than removing the row".
    //
    // This used to assert the tombstone came back from `list`, which was true
    // of the fake and false of the adapter — the real query carries
    // `isNull(contacts.deletedAt)`. Found by the #56 audit.
    const list = await contacts.list('user-1');
    expect(isOk(list)).toBe(true);
    if (isOk(list)) {
      expect(list.value).toHaveLength(0);
    }
  });

  it('is a no-op success when the contact was never added', async () => {
    const contacts = new FakeContactRepository();
    const result = await removeContact({ contacts }, { ownerId: 'user-1', contactId: 'user-2' });
    expect(isOk(result)).toBe(true);
  });
});
