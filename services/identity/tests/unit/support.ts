import { fixedClock } from '@ott/kernel';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import {
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

export const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

export const profile = (id: string, name: string, deletedAt: Date | null = null): Profile => {
  const email = createEmail(`${id}@example.com`);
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

/** An, Bình and Chi, with empty request and block stores — the people ports every D-120 use case takes. */
export const people = () => ({
  profiles: new FakeProfileRepository([profile('an', 'An'), profile('binh', 'Bình'), profile('chi', 'Chi')]),
  requests: new FakeFriendRequestRepository(),
  blocks: new FakeBlockRepository(),
  clock,
});
