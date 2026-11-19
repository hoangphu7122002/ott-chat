import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { updateProfile } from '@identity/application/update-profile.js';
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

describe('updateProfile — avatar (FR-1.3)', () => {
  it('sets the avatar without touching the name', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', avatarUrl: 'https://cdn.example.com/a.png' },
    );
    expect(isOk(result)).toBe(true);

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.avatarUrl).toBe('https://cdn.example.com/a.png');
    expect(after.ok && after.value.displayName.value).toBe('Alice');
  });

  it('clears the avatar with null', async () => {
    const profiles = new FakeProfileRepository([{ ...alice, avatarUrl: 'https://cdn.example.com/a.png' }]);
    await updateProfile({ profiles }, { callerId: 'user-1', targetId: 'user-1', avatarUrl: null });

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.avatarUrl).toBeNull();
  });

  it('writes nothing when the avatar is invalid, even with a valid name alongside it', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', displayName: 'Alice B', avatarUrl: 'javascript:alert(1)' },
    );
    expect(isErr(result)).toBe(true);

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.displayName.value).toBe('Alice');
  });

  it('rejects an update that changes nothing', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile({ profiles }, { callerId: 'user-1', targetId: 'user-1' });
    expect(isErr(result)).toBe(true);
  });
});

describe('updateProfile — cover (FR-1.3, D-167)', () => {
  it('sets the cover without touching the name or the avatar', async () => {
    const profiles = new FakeProfileRepository([{ ...alice, avatarUrl: 'https://cdn.example.com/a.png' }]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', coverUrl: 'https://cdn.example.com/c.webp' },
    );
    expect(isOk(result)).toBe(true);

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.coverUrl).toBe('https://cdn.example.com/c.webp');
    expect(after.ok && after.value.avatarUrl).toBe('https://cdn.example.com/a.png');
    expect(after.ok && after.value.displayName.value).toBe('Alice');
  });

  it('clears the cover with null, leaving the avatar', async () => {
    const profiles = new FakeProfileRepository([
      { ...alice, avatarUrl: 'https://cdn.example.com/a.png', coverUrl: 'https://cdn.example.com/c.webp' },
    ]);
    await updateProfile({ profiles }, { callerId: 'user-1', targetId: 'user-1', coverUrl: null });

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.coverUrl).toBeNull();
    expect(after.ok && after.value.avatarUrl).toBe('https://cdn.example.com/a.png');
  });

  it('writes nothing when the cover is invalid, even with a valid name alongside it', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', displayName: 'Alice B', coverUrl: 'javascript:alert(1)' },
    );
    expect(isErr(result)).toBe(true);

    const after = await profiles.findById('user-1');
    expect(after.ok && after.value.displayName.value).toBe('Alice');
  });

  it('refuses a cover on another person’s profile', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-2', targetId: 'user-1', coverUrl: 'https://cdn.example.com/c.webp' },
    );
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });
});
