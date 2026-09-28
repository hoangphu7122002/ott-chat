import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { addContact } from '@identity/application/add-contact.js';
import { removeContact } from '@identity/application/remove-contact.js';
import { listContacts } from '@identity/application/list-contacts.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import { FakeContactRepository, FakeProfileRepository } from '@identity/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const profile = (id: string, name: string, deletedAt: Date | null = null): Profile => {
  const email = createEmail(`${id}@example.com`);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return { id, email: email.value, displayName: displayName.value, avatarUrl: null, deletedAt };
};

describe('listContacts', () => {
  it('lists every active contact', async () => {
    const contacts = new FakeContactRepository();
    const profiles = new FakeProfileRepository([profile('user-2', 'Bob'), profile('user-3', 'Carol')]);
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-3' });

    const result = await listContacts({ contacts, profiles }, { ownerId: 'user-1' });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.map((c) => c.contact.contactId).sort()).toEqual(['user-2', 'user-3']);
    }
  });

  it('carries the person each contact names — FR-1.6 "the person appears", not an id', async () => {
    const contacts = new FakeContactRepository();
    const profiles = new FakeProfileRepository([profile('user-2', 'Bob')]);
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });

    const result = await listContacts({ contacts, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value[0]?.profile?.displayName.value).toBe('Bob');
  });

  it('keeps a contact whose profile is gone, with no profile — still the owner’s to remove', async () => {
    const contacts = new FakeContactRepository();
    const profiles = new FakeProfileRepository([profile('user-2', 'Bob', new Date())]);
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });

    const result = await listContacts({ contacts, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value).toEqual([expect.objectContaining({ profile: null })]);
  });

  it('excludes a removed (soft-deleted) contact', async () => {
    const contacts = new FakeContactRepository();
    const profiles = new FakeProfileRepository([profile('user-2', 'Bob')]);
    await addContact({ contacts, clock }, { ownerId: 'user-1', contactId: 'user-2' });
    await removeContact({ contacts }, { ownerId: 'user-1', contactId: 'user-2' });

    const result = await listContacts({ contacts, profiles }, { ownerId: 'user-1' });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toHaveLength(0);
  });
});
