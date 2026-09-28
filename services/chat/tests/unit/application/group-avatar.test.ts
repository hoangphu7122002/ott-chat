import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar.js';
import { MEDIA_URL_TTL_SECONDS } from '@chat/contract/api/media.js';
import { requestGroupAvatarUpload } from '@chat/application/request-group-avatar-upload.js';
import { resolveGroupAvatarKey } from '@chat/application/resolve-group-avatar-key.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { FakeAvatarStorage, FakeConversationRepository } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const GROUP = '00000000-0000-7000-8000-00000000000a';
const OTHER_GROUP = '00000000-0000-7000-8000-00000000000b';
const DIRECT = '00000000-0000-7000-8000-00000000000c';
const OWNER = '00000000-0000-7000-8000-000000000001';
const MEMBER = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';
const groupKey = `avatars/conversations/${GROUP}/${FILE}.webp`;

const group = (id: string, deletedAt: Date | null = null): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: OWNER,
  createdAt: NOW,
  deletedAt,
});

const direct: Conversation = {
  id: DIRECT,
  kind: { value: 'direct' },
  directKey: `${OWNER}:${MEMBER}`,
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
};

const setup = () => ({
  conversations: new FakeConversationRepository([group(GROUP), group(OTHER_GROUP), direct]),
  avatars: new FakeAvatarStorage(),
});

describe('requestGroupAvatarUpload (FR-2.6, D-122)', () => {
  it('presigns a fresh key under the group’s prefix for its owner, capped and for 5 minutes', async () => {
    const ports = setup();
    const result = await requestGroupAvatarUpload(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      contentType: 'image/webp',
      sizeBytes: 4096,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.key).toMatch(new RegExp(`^avatars/conversations/${GROUP}/[0-9a-f-]{36}\\.webp$`));
    expect(ports.avatars.presigned).toEqual([
      {
        key: result.value.key,
        contentType: 'image/webp',
        maxBytes: AVATAR_MAX_BYTES,
        expiresSeconds: MEDIA_URL_TTL_SECONDS.upload,
      },
    ]);
  });

  it('refuses a member who is not the owner, and signs nothing', async () => {
    const ports = setup();
    const result = await requestGroupAvatarUpload(ports, {
      conversationId: GROUP,
      callerId: MEMBER,
      contentType: 'image/webp',
      sizeBytes: 4096,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(ports.avatars.presigned).toEqual([]);
  });

  it('refuses a direct conversation, which has no avatar', async () => {
    const ports = setup();
    const result = await requestGroupAvatarUpload(ports, {
      conversationId: DIRECT,
      callerId: OWNER,
      contentType: 'image/webp',
      sizeBytes: 1,
    });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses an oversize avatar', async () => {
    const ports = setup();
    const result = await requestGroupAvatarUpload(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      contentType: 'image/webp',
      sizeBytes: AVATAR_MAX_BYTES + 1,
    });
    expect(!result.ok && result.error.code).toBe('INVALID');
    expect(ports.avatars.presigned).toEqual([]);
  });

  it('answers NOT_FOUND for a deleted group', async () => {
    const ports = {
      conversations: new FakeConversationRepository([group(GROUP, NOW)]),
      avatars: new FakeAvatarStorage(),
    };
    const result = await requestGroupAvatarUpload(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      contentType: 'image/webp',
      sizeBytes: 1,
    });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });
});

describe('resolveGroupAvatarKey (FR-2.6, D-122, D-53)', () => {
  it('turns the owner’s uploaded key into its public URL', async () => {
    const ports = setup();
    ports.avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: 4096 });

    const result = await resolveGroupAvatarKey(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      key: groupKey,
    });
    expect(result).toEqual({ ok: true, value: `https://cdn.test/${groupKey}` });
  });

  it('refuses a non-owner before storage is asked anything', async () => {
    const ports = setup();
    ports.avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: 4096 });

    const result = await resolveGroupAvatarKey(ports, {
      conversationId: GROUP,
      callerId: MEMBER,
      key: groupKey,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(ports.avatars.headCalls).toBe(0);
  });

  it('refuses another group’s key, even from an owner of both', async () => {
    const ports = setup();
    const otherKey = `avatars/conversations/${OTHER_GROUP}/${FILE}.webp`;
    ports.avatars.objects.set(otherKey, { contentType: 'image/webp', sizeBytes: 4096 });

    const result = await resolveGroupAvatarKey(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      key: otherKey,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(ports.avatars.headCalls).toBe(0);
  });

  it('refuses a user avatar key or a media key (wrong prefix)', async () => {
    const ports = setup();
    for (const key of [`avatars/users/${OWNER}/${FILE}.webp`, `uploads/${OWNER}/${FILE}`]) {
      const result = await resolveGroupAvatarKey(ports, { conversationId: GROUP, callerId: OWNER, key });
      expect(!result.ok && result.error.code, key).toBe('FORBIDDEN');
    }
  });

  it('refuses a key with no object behind it as NOT_FOUND', async () => {
    const ports = setup();
    const result = await resolveGroupAvatarKey(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      key: groupKey,
    });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses an object S3 reports as oversize', async () => {
    const ports = setup();
    ports.avatars.objects.set(groupKey, { contentType: 'image/webp', sizeBytes: AVATAR_MAX_BYTES + 1 });
    const result = await resolveGroupAvatarKey(ports, {
      conversationId: GROUP,
      callerId: OWNER,
      key: groupKey,
    });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});
