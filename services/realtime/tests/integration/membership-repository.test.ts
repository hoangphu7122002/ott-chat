import { describe, expect, it } from 'vitest';
import { createMembershipRepository } from '@realtime/adapters/outbound/store/membership-repository.js';
import { addConversationMember, db, newConversationId, newUserId } from './support.js';

const repository = createMembershipRepository(db);

describe('the membership read: listMembers', () => {
  it('includes the sender — unlike notification, fan-out must reach their other devices too (FR-9.1)', async () => {
    const conversationId = newConversationId();
    const sender = newUserId();
    const other = newUserId();
    await addConversationMember(conversationId, sender);
    await addConversationMember(conversationId, other);

    const result = await repository.listMembers(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((m) => m.userId).sort()).toEqual([other, sender].sort());
  });

  it('excludes a member who left or was removed (FR-2.4)', async () => {
    const conversationId = newConversationId();
    const stillHere = newUserId();
    const left = newUserId();
    await addConversationMember(conversationId, stillHere);
    await addConversationMember(conversationId, left, { deleted: true });

    const result = await repository.listMembers(conversationId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((m) => m.userId)).toEqual([stillHere]);
  });

  it('returns an empty list for a conversation with no active members', async () => {
    const result = await repository.listMembers(newConversationId());

    expect(result).toEqual({ ok: true, value: [] });
  });
});
