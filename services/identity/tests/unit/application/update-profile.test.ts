import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { updateProfile } from '../../../internal/application/update-profile.js';
import { createEmail } from '../../../internal/domain/email.js';
import { createDisplayName } from '../../../internal/domain/display-name.js';
import type { Profile } from '../../../internal/domain/profile.js';
import { FakeProfileRepository } from '../fakes.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const alice: Profile = {
  id: 'user-1',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  deletedAt: null,
};

describe('updateProfile', () => {
  it('lets a user change their own display name', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', displayName: 'Alice B' },
    );
    expect(isOk(result)).toBe(true);

    const after = await profiles.findById('user-1');
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.value.displayName.value).toBe('Alice B');
  });

  it('forbids a caller from renaming another user', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-2', targetId: 'user-1', displayName: 'Mallory' },
    );
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.code).toBe('FORBIDDEN');

    const after = await profiles.findById('user-1');
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.value.displayName.value).toBe('Alice');
  });

  it('rejects an invalid display name', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', displayName: '   ' },
    );
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });

  it('treats a soft-deleted profile as not-found, even for its own owner', async () => {
    const deleted: Profile = { ...alice, deletedAt: new Date('2026-01-01T00:00:00.000Z') };
    const profiles = new FakeProfileRepository([deleted]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', displayName: 'Alice B' },
    );
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });
});
