import { describe, expect, it } from 'vitest';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import {
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  setTestPrivacy,
  softDeleteTestMember,
  softDeleteTestProfile,
  sql,
  testUserId,
} from './support.js';

const repository = createMembershipRepository(db);

describe('the membership repository: add + find', () => {
  it('finds a membership it just added', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();

    const added = await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    const found = await repository.find(conversationId, userId);

    expect(added.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value?.conversationId).toBe(conversationId);
    expect(found.value?.userId).toBe(userId);
    expect(found.value?.role.value).toBe('member');
    expect(found.value?.joinedAtSeq).toBe(0);
    expect(found.value?.deletedAt).toBeNull();
  });

  it('is idempotent: re-adding a previously removed member revives the row', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    await repository.remove(conversationId, userId, new Date());

    const revived = await repository.add(conversationId, userId, { value: 'owner' }, 5, new Date());
    const found = await repository.find(conversationId, userId);

    expect(revived.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value?.deletedAt).toBeNull();
    expect(found.value?.role.value).toBe('owner');
    // D-163: a revival keeps the original floor — the 5 offered is for someone never in.
    expect(found.value?.joinedAtSeq).toBe(0);
  });

  it("a rejoin with the sentinel (0) keeps the first join's head, not today's and not the beginning", async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    // Three messages exist before this user ever joins.
    await createTestMessage(conversationId);
    await createTestMessage(conversationId);
    const m3 = await createTestMessage(conversationId);

    // First join, with the sentinel: the trigger resolves it to the head (m3.seq).
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    const firstJoin = await repository.find(conversationId, userId);
    expect(firstJoin.ok).toBe(true);
    if (!firstJoin.ok) return;
    expect(firstJoin.value?.joinedAtSeq).toBe(m3.seq);

    // Leave, then rejoin with the same sentinel — an ON CONFLICT revival,
    // which never runs the before-insert trigger. It must resolve to the
    // same head rather than silently reverting to 0.
    await repository.remove(conversationId, userId, new Date());
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());
    const rejoin = await repository.find(conversationId, userId);

    expect(rejoin.ok).toBe(true);
    if (!rejoin.ok) return;
    expect(rejoin.value?.joinedAtSeq).toBe(m3.seq);
  });

  it('re-adding a live member leaves their role and history floor untouched', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await repository.add(conversationId, userId, { value: 'owner' }, 0, new Date());
    const before = await repository.find(conversationId, userId);
    await createTestMessage(conversationId);
    const later = await createTestMessage(conversationId);

    await repository.add(conversationId, userId, { value: 'member' }, later.seq, new Date());
    const after = await repository.find(conversationId, userId);

    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(after.value?.joinedAtSeq).toBe(before.value?.joinedAtSeq);
    expect(after.value?.role.value).toBe('owner');
  });
});

describe('the membership repository: find', () => {
  it('returns null, not an error, when there is no membership', async () => {
    const { id: conversationId } = await createTestGroupConversation();

    const result = await repository.find(conversationId, testUserId());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeNull();
  });
});

describe('the membership repository: remove + find/listMembers', () => {
  it('a soft-deleted membership is invisible to find', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const userId = testUserId();
    await repository.add(conversationId, userId, { value: 'member' }, 0, new Date());

    const removed = await repository.remove(conversationId, userId, new Date());
    const found = await repository.find(conversationId, userId);

    expect(removed.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value).toBeNull();
  });

  it('a soft-deleted membership is invisible to listMembers', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const kept = testUserId();
    const removed = testUserId();
    await repository.add(conversationId, kept, { value: 'member' }, 0, new Date());
    await repository.add(conversationId, removed, { value: 'member' }, 0, new Date());

    await repository.remove(conversationId, removed, new Date());
    const result = await repository.listMembers(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const userIds = result.value.map((m) => m.userId);
    expect(userIds).toContain(kept);
    expect(userIds).not.toContain(removed);
  });
});

/**
 * T10. The name a group thread labels a run of messages with, read straight out
 * of `identity.profiles` in the same statement — a cross-schema *read*, which
 * AGENTS rule 6 allows, needing no foreign key because there are none (D-104).
 */
describe('the membership repository: listMembersWithNames', () => {
  it('resolves a group member to the name identity has for them', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const profile = await createTestProfile({ displayName: 'Nguyễn Hoàng An' });
    await repository.add(conversationId, profile.id, { value: 'member' }, 0, new Date());

    const result = await repository.listMembersWithNames(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const found = result.value.find((entry) => entry.membership.userId === profile.id);
    expect(found?.displayName).toBe('Nguyễn Hoàng An');
  });

  it('carries each member’s avatar URL, a departed one’s included (D-122)', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const withAvatar = await createTestProfile({ displayName: 'An' });
    const without = await createTestProfile({ displayName: 'Bình' });
    const url = `https://cdn.test/avatars/users/${withAvatar.id}/a.webp`;
    await sql`update chat.users set avatar_url = ${url} where id = ${withAvatar.id}`;
    await repository.add(conversationId, withAvatar.id, { value: 'member' }, 0, new Date());
    await repository.add(conversationId, without.id, { value: 'member' }, 0, new Date());
    await softDeleteTestMember(conversationId, withAvatar.id);

    const result = await repository.listMembersWithNames(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.value.map((entry) => [entry.membership.userId, entry.avatarUrl]));
    expect(byId.get(withAvatar.id)).toBe(url);
    expect(byId.get(without.id)).toBeNull();
  });

  it('carries each member’s read-receipt flag, shared when chat has no row (D-173)', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const hides = await createTestProfile({ displayName: 'An' });
    const shares = await createTestProfile({ displayName: 'Bình' });
    const noRow = testUserId();
    await setTestPrivacy(hides.id, { showReadReceipts: false });
    for (const id of [hides.id, shares.id, noRow]) {
      await repository.add(conversationId, id, { value: 'member' }, 0, new Date());
    }

    const result = await repository.listMembersWithNames(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const flags = new Map(result.value.map((entry) => [entry.membership.userId, entry.showReadReceipts]));
    expect(flags.get(hides.id)).toBe(false);
    expect(flags.get(shares.id)).toBe(true);
    expect(flags.get(noRow)).toBe(true);
  });

  it('still resolves a SOFT-DELETED profile, with its name', async () => {
    // The point of a soft delete here: nothing is ever hard-deleted so that a
    // reference stays resolvable (AGENTS rule 6, NFR-10). A deleted account
    // still sent the messages it sent, and they must not lose their name.
    const { id: conversationId } = await createTestGroupConversation();
    const profile = await createTestProfile({ displayName: 'Trần Thị Bình' });
    await repository.add(conversationId, profile.id, { value: 'member' }, 0, new Date());

    await softDeleteTestProfile(profile.id);
    const result = await repository.listMembersWithNames(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const found = result.value.find((entry) => entry.membership.userId === profile.id);
    expect(found, 'a soft-deleted profile must still resolve, not disappear').toBeDefined();
    expect(found?.displayName).toBe('Trần Thị Bình');
  });

  it('still carries a member who LEFT, with their name and their tombstone', async () => {
    // Leaving is a soft delete and the messages a member sent stay (GLOSSARY
    // "Member"). `listMembers` drops them, correctly — fan-out must not post to
    // someone who left. This one keeps them, so the thread can still name them.
    const { id: conversationId } = await createTestGroupConversation();
    const profile = await createTestProfile({ displayName: 'Lê Văn Cường' });
    await repository.add(conversationId, profile.id, { value: 'member' }, 0, new Date());
    await repository.remove(conversationId, profile.id, new Date());

    const live = await repository.listMembers(conversationId);
    const all = await repository.listMembersWithNames(conversationId);

    expect(live.ok && live.value.map((m) => m.userId)).not.toContain(profile.id);
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    const found = all.value.find((entry) => entry.membership.userId === profile.id);
    expect(found?.displayName).toBe('Lê Văn Cường');
    expect(found?.membership.deletedAt).not.toBeNull();
  });

  it('reports no name rather than dropping a member identity never knew', async () => {
    // There is no foreign key to `identity.profiles` (D-104), so a membership
    // can name an id with no profile row. An inner join would delete that
    // member from a list authorisation depends on.
    const { id: conversationId } = await createTestGroupConversation();
    const ghost = testUserId();
    await repository.add(conversationId, ghost, { value: 'member' }, 0, new Date());

    const result = await repository.listMembersWithNames(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const found = result.value.find((entry) => entry.membership.userId === ghost);
    expect(found).toBeDefined();
    expect(found?.displayName).toBeNull();
  });
});
