import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { getProfile } from '@identity/application/get-profile.js';
import { createEmail } from '@identity/domain/email.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import type { Profile } from '@identity/domain/profile.js';
import { FakeProfileRepository } from '@identity/tests/unit/fakes.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const alice: Profile = {
  id: 'user-1',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt: null,
};

describe('getProfile', () => {
  it('returns the profile when it exists and is active', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await getProfile({ profiles }, { id: 'user-1' });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.id).toBe('user-1');
  });

  it('returns not-found for a profile that does not exist', async () => {
    const profiles = new FakeProfileRepository([]);
    const result = await getProfile({ profiles }, { id: 'missing' });
    expect(isErr(result)).toBe(true);
  });

  it('returns not-found for a soft-deleted profile', async () => {
    const deleted: Profile = { ...alice, deletedAt: new Date('2026-01-01T00:00:00.000Z') };
    const profiles = new FakeProfileRepository([deleted]);
    const result = await getProfile({ profiles }, { id: 'user-1' });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });
});
