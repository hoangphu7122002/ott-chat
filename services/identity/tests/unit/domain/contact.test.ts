import { describe, expect, it } from 'vitest';
import { isDeleted, type Contact } from '@identity/domain/contact.js';

const makeContact = (deletedAt: Date | null): Contact => ({
  ownerId: 'user-1',
  contactId: 'user-2',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt,
  displayName: 'Bình',
});

describe('Contact', () => {
  it('is not deleted when deletedAt is null', () => {
    expect(isDeleted(makeContact(null))).toBe(false);
  });

  it('is deleted once deletedAt is set', () => {
    expect(isDeleted(makeContact(new Date('2026-02-01T00:00:00.000Z')))).toBe(true);
  });
});
