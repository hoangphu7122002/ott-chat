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
  showReadReceipts: true,
  showLastSeen: true,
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

  // FR-3.9, D-173
  it('turns read receipts off without touching last seen or the name', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-1', targetId: 'user-1', showReadReceipts: false },
    );
    expect(isOk(result)).toBe(true);
    const after = await profiles.findById('user-1');
    if (!after.ok) throw new Error('missing');
    expect(after.value.showReadReceipts).toBe(false);
    expect(after.value.showLastSeen).toBe(true);
    expect(after.value.displayName.value).toBe('Alice');
  });

  it('turns last seen off and back on', async () => {
    const profiles = new FakeProfileRepository([alice]);
    await updateProfile({ profiles }, { callerId: 'user-1', targetId: 'user-1', showLastSeen: false });
    const off = await profiles.findById('user-1');
    if (off.ok) expect(off.value.showLastSeen).toBe(false);
    await updateProfile({ profiles }, { callerId: 'user-1', targetId: 'user-1', showLastSeen: true });
    const on = await profiles.findById('user-1');
    if (on.ok) expect(on.value.showLastSeen).toBe(true);
  });

  it('forbids changing another user’s privacy', async () => {
    const profiles = new FakeProfileRepository([alice]);
    const result = await updateProfile(
      { profiles },
      { callerId: 'user-2', targetId: 'user-1', showReadReceipts: false },
    );
    expect(isErr(result)).toBe(true);
  });
});
