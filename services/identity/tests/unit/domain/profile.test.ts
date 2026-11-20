import { describe, expect, it } from 'vitest';
import { isDeleted, type Profile } from '@identity/domain/profile.js';
import { createEmail } from '@identity/domain/email.js';
import { createDisplayName } from '@identity/domain/display-name.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const makeProfile = (deletedAt: Date | null): Profile => ({
  id: 'user-1',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt,
});

describe('Profile', () => {
  it('is not deleted when deletedAt is null', () => {
    expect(isDeleted(makeProfile(null))).toBe(false);
  });

  it('is deleted once deletedAt is set', () => {
    expect(isDeleted(makeProfile(new Date('2026-01-01T00:00:00.000Z')))).toBe(true);
  });
});
