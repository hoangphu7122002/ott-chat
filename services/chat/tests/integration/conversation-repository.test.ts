import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  db,
  softDeleteTestConversation,
  softDeleteTestMember,
  sql,
  testUserId,
} from './support.js';

const repository = createConversationRepository(db);

describe('the conversation repository: createDirect + findById', () => {
  it('finds a direct conversation it just created', async () => {
    const id = uuidv7();
    const directKey = `${id}:direct`;
    const now = new Date();

    const created = await repository.createDirect(id, directKey, now);
    const found = await repository.findById(id);

    expect(created.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.id).toBe(id);
    expect(found.value.kind.value).toBe('direct');
    expect(found.value.directKey).toBe(directKey);
    expect(found.value.groupName).toBeNull();
    expect(found.value.ownerId).toBeNull();
    expect(found.value.deletedAt).toBeNull();
  });
});

describe('the conversation repository: findById', () => {
  it('reports not found for an id that was never created', async () => {
    const result = await repository.findById(uuidv7());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('reports not found for a soft-deleted conversation', async () => {
    const { id } = await createTestDirectConversation();
    await softDeleteTestConversation(id);

    const result = await repository.findById(id);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the conversation repository: findDirectByKey', () => {
  it('returns null, not an error, when no conversation has that key', async () => {
    const result = await repository.findDirectByKey(`nobody:${uuidv7()}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeNull();
  });

  it('finds the direct conversation with that key', async () => {
    const { id, directKey } = await createTestDirectConversation();

    const result = await repository.findDirectByKey(directKey);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.id).toBe(id);
  });
});

describe('the conversation repository: createGroup', () => {
  it('creates a group with a name and an owner', async () => {
    const ownerId = testUserId();
    const id = uuidv7();

    const created = await repository.createGroup(id, { value: 'Study group' }, ownerId, new Date());

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.kind.value).toBe('group');
    expect(created.value.groupName?.value).toBe('Study group');
    expect(created.value.ownerId).toBe(ownerId);
    expect(created.value.directKey).toBeNull();
  });
});

describe('the conversation repository: renameGroup', () => {
  it('renames a group that exists', async () => {
    const { id } = await createTestGroupConversation();

    const renamed = await repository.renameGroup(id, { value: 'New name' });
    const found = await repository.findById(id);

    expect(renamed.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.groupName?.value).toBe('New name');
  });

  it('reports not found when the conversation does not exist', async () => {
    const result = await repository.renameGroup(uuidv7(), { value: 'Nobody' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the conversation repository: transferOwnership', () => {
  it('transfers ownership to another member', async () => {
    const { id } = await createTestGroupConversation();
    const newOwnerId = testUserId();

    const transferred = await repository.transferOwnership(id, newOwnerId);
    const found = await repository.findById(id);

    expect(transferred.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.ownerId).toBe(newOwnerId);
  });

  it('moves the owner role on the membership rows with it (FR-2.7)', async () => {
    const { id, ownerId } = await createTestGroupConversation();
    const newOwnerId = testUserId();
    const bystanderId = testUserId();
    await addTestMember(id, ownerId, { role: 'owner' });
    await addTestMember(id, newOwnerId);
    await addTestMember(id, bystanderId);

    await repository.transferOwnership(id, newOwnerId);
    const rows = await sql<{ user_id: string; role: string }[]>`
      select user_id, role from chat.conversation_members where conversation_id = ${id}`;

    const roleOf = (userId: string) => rows.find((r) => r.user_id === userId)?.role;
    expect(roleOf(newOwnerId)).toBe('owner');
    expect(roleOf(ownerId)).toBe('member');
    expect(roleOf(bystanderId)).toBe('member');
  });

  it('reports not found when the conversation does not exist', async () => {
    const result = await repository.transferOwnership(uuidv7(), testUserId());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the conversation repository: listForUser', () => {
  it('lists only conversations the user currently belongs to', async () => {
    const userId = testUserId();
    const belongs = await createTestGroupConversation();
    const doesNotBelong = await createTestGroupConversation();
    await addTestMember(belongs.id, userId);
    await addTestMember(doesNotBelong.id, testUserId());

    const result = await repository.listForUser(userId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.value.map((c) => c.id);
    expect(ids).toContain(belongs.id);
    expect(ids).not.toContain(doesNotBelong.id);
  });

  it('excludes a conversation the user was removed from', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await softDeleteTestMember(id, userId);

    const result = await repository.listForUser(userId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((c) => c.id)).not.toContain(id);
  });
});
