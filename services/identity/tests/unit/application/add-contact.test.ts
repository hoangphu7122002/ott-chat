import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk } from '@ott/kernel';
import { addContact } from '@identity/application/add-contact.js';
import { FakeContactRepository } from '@identity/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

describe('addContact', () => {
  it('adds a contact', async () => {
    const contacts = new FakeContactRepository();
    const result = await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    expect(isOk(result)).toBe(true);

    const list = await contacts.list('user-1');
    expect(isOk(list)).toBe(true);
    if (isOk(list)) expect(list.value.map((c) => c.contactId)).toEqual(['user-2']);
  });

  it('rejects adding yourself', async () => {
    const contacts = new FakeContactRepository();
    const result = await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-1' });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('INVALID');
  });

  it('is idempotent: adding the same contact twice does not error or duplicate', async () => {
    const contacts = new FakeContactRepository();
    const first = await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    const second = await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });

    expect(isOk(first)).toBe(true);
    expect(isOk(second)).toBe(true);

    const list = await contacts.list('user-1');
    expect(isOk(list)).toBe(true);
    if (isOk(list)) expect(list.value).toHaveLength(1);
  });
});
