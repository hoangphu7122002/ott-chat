import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getConversations, patchConversation } from '@chat/adapters/inbound/http/handlers.js';
import { postConversationAvatarUploadUrl } from '@chat/adapters/inbound/http/handlers/avatar.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeAvatarStorage,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  systemMessages,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));
const ALICE = '00000000-0000-7000-8000-000000000001';
const BOB = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';
const groupKey = `avatars/conversations/conv-1/${FILE}.webp`;

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: ALICE, email: 'alice@example.com' });
  if (token === 'bob-token') return ok({ userId: BOB, email: 'bob@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

/** A group `conv-1` owned by Alice, with Bob as a plain member. */
async function makeDeps(overrides: Partial<ChatDeps> = {}): Promise<ChatDeps> {
  const conversations = new FakeConversationRepository();
  const deps: ChatDeps = withTransaction({
    conversations,
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  });
  await deps.conversations.createGroup('conv-1', { value: 'Study Group' }, ALICE, clock.now());
  await deps.memberships.add('conv-1', ALICE, { value: 'owner' }, 1, clock.now());
  await deps.memberships.add('conv-1', BOB, { value: 'member' }, 1, clock.now());
  conversations.seedMember('conv-1', ALICE);
  conversations.seedMember('conv-1', BOB);
  return deps;
}

const as = (token: string, body: unknown): HttpRequest => ({
  headers: { authorization: `Bearer ${token}` },
  params: { id: 'conv-1' },
  query: {},
  body,
});

describe('POST /conversations/:id/avatar/upload-url (FR-2.6, D-122)', () => {
  it('answers the owner 201 with a presigned POST under the group’s prefix', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await postConversationAvatarUploadUrl(
      deps,
      as('alice-token', { contentType: 'image/webp', sizeBytes: 2048 }),
    );
    expect(response.status).toBe(201);
    expect((response.body as { key: string }).key.startsWith('avatars/conversations/conv-1/')).toBe(true);
  });

  it('refuses a plain member with 403', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await postConversationAvatarUploadUrl(
      deps,
      as('bob-token', { contentType: 'image/webp', sizeBytes: 2048 }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 404 where no bucket is configured', async () => {
    const deps = await makeDeps();
    const response = await postConversationAvatarUploadUrl(
      deps,
      as('alice-token', { contentType: 'image/webp', sizeBytes: 1 }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 400 for an oversize avatar', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await postConversationAvatarUploadUrl(
      deps,
      as('alice-token', { contentType: 'image/webp', sizeBytes: 10 * 1024 * 1024 }),
    );
    expect(response.status).toBe(400);
  });
});

describe('PATCH /conversations/:id { avatarKey } (FR-2.6, D-122, D-53)', () => {
  it('stores the public URL of the owner’s uploaded key, and the list carries it', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = await makeDeps({ avatars });

    const response = await patchConversation(deps, as('alice-token', { avatarKey: groupKey }));
    expect(response.status).toBe(204);

    const listed = await getConversations(deps, as('alice-token', undefined));
    expect(JSON.stringify(listed.body)).toContain(`https://cdn.test/${groupKey}`);
  });

  it('refuses a non-owner with 403 and does not look the key up', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = await makeDeps({ avatars });

    const response = await patchConversation(deps, as('bob-token', { avatarKey: groupKey }));
    expect(response.status).toBe(403);
    expect(avatars.headCalls).toBe(0);
  });

  it('refuses another group’s key with 403 and leaves the name alone', async () => {
    const avatars = new FakeAvatarStorage();
    const otherKey = `avatars/conversations/conv-2/${FILE}.webp`;
    avatars.objects.set(otherKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = await makeDeps({ avatars });

    const response = await patchConversation(
      deps,
      as('alice-token', { avatarKey: otherKey, name: 'Hijacked' }),
    );
    expect(response.status).toBe(403);
    const found = await deps.conversations.findById('conv-1');
    expect(found.ok && found.value.groupName?.value).toBe('Study Group');
  });

  it('refuses a key with nothing uploaded behind it with 404', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await patchConversation(deps, as('alice-token', { avatarKey: groupKey }));
    expect(response.status).toBe(404);
  });

  it('refuses avatarKey and avatarUrl together with 400', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await patchConversation(
      deps,
      as('alice-token', { avatarKey: groupKey, avatarUrl: null }),
    );
    expect(response.status).toBe(400);
  });
});

describe('PATCH /conversations/:id writes avatar_changed on both routes (D-121)', () => {
  const lines = (deps: ChatDeps) => {
    if (!(deps.messages instanceof FakeMessageRepository)) throw new Error('expected the fake');
    return systemMessages(deps.messages).map((m) => m.system);
  };

  it('{ avatarKey }: one avatar_changed line by the owner', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = await makeDeps({ avatars });

    const response = await patchConversation(deps, as('alice-token', { avatarKey: groupKey }));
    expect(response.status).toBe(204);
    expect(lines(deps)).toEqual([{ type: 'avatar_changed', actorId: ALICE }]);
  });

  it('{ avatarUrl }: one avatar_changed line by the owner', async () => {
    const deps = await makeDeps();
    const response = await patchConversation(
      deps,
      as('alice-token', { avatarUrl: 'https://example.com/a.png' }),
    );
    expect(response.status).toBe(204);
    expect(lines(deps)).toEqual([{ type: 'avatar_changed', actorId: ALICE }]);
  });

  it('a refused key writes no line', async () => {
    const deps = await makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await patchConversation(deps, as('alice-token', { avatarKey: groupKey }));
    expect(response.status).toBe(404);
    expect(lines(deps)).toEqual([]);
  });
});
