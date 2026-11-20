import { describe, expect, it } from 'vitest';
import { isOk } from '@ott/kernel';
import { searchUsers } from '@identity/application/search-users.js';
import { createEmail } from '@identity/domain/email.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import type { Profile } from '@identity/domain/profile.js';
import { FakeProfileRepository } from '@identity/tests/unit/fakes.js';

const makeProfile = (
  id: string,
  emailAddress: string,
  name: string,
  deletedAt: Date | null = null,
): Profile => {
  const email = createEmail(emailAddress);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return {
    id,
    email: email.value,
    displayName: displayName.value,
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
    deletedAt,
  };
};

describe('searchUsers', () => {
  it('finds a matching user by name without exposing their email address', async () => {
    const bob = makeProfile('user-2', 'bob@example.com', 'Bob');
    const profiles = new FakeProfileRepository([makeProfile('user-1', 'alice@example.com', 'Alice'), bob]);

    const result = await searchUsers({ profiles }, { callerId: 'user-1', query: 'Bob', limit: 10 });

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      const match = result.value[0]!;
      expect(match.id).toBe('user-2');
      expect(match.displayName).toBe('Bob');
      expect(JSON.stringify(match)).not.toContain('bob@example.com');
    }
  });

  it("does include the caller's own email in their own result", async () => {
    const profiles = new FakeProfileRepository([makeProfile('user-1', 'alice@example.com', 'Alice')]);

    const result = await searchUsers({ profiles }, { callerId: 'user-1', query: 'Alice', limit: 10 });

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value[0]!.email).toBe('alice@example.com');
    }
  });

  it('excludes soft-deleted profiles', async () => {
    const deleted = makeProfile('user-3', 'carol@example.com', 'Carol', new Date('2026-01-01T00:00:00.000Z'));
    const profiles = new FakeProfileRepository([deleted]);

    const result = await searchUsers({ profiles }, { callerId: 'user-1', query: 'Carol', limit: 10 });

    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value).toHaveLength(0);
  });
});
