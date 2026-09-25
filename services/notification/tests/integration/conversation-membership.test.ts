import { describe, expect, it } from 'vitest';
import { createConversationMembership } from '@notification/adapters/outbound/store/conversation-membership.js';
import { addConversationMember, newConversationId, newUserId, db } from './support.js';

const repository = createConversationMembership(db);

describe('the conversation membership read: listActiveRecipients', () => {
  it('returns active members other than the excluded one', async () => {
    const conversationId = newConversationId();
    const sender = newUserId();
    const r1 = newUserId();
    const r2 = newUserId();
    await addConversationMember(conversationId, sender);
    await addConversationMember(conversationId, r1);
    await addConversationMember(conversationId, r2);

    const result = await repository.listActiveRecipients(conversationId, sender);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sort()).toEqual([r1, r2].sort());
  });

  it('excludes a member who left or was removed', async () => {
    const conversationId = newConversationId();
    const sender = newUserId();
    const stillHere = newUserId();
    const left = newUserId();
    await addConversationMember(conversationId, sender);
    await addConversationMember(conversationId, stillHere);
    await addConversationMember(conversationId, left, { deleted: true });

    const result = await repository.listActiveRecipients(conversationId, sender);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([stillHere]);
  });

  it('returns an empty list for a conversation with no other active members', async () => {
    const conversationId = newConversationId();
    const sender = newUserId();
    await addConversationMember(conversationId, sender);

    const result = await repository.listActiveRecipients(conversationId, sender);

    expect(result).toEqual({ ok: true, value: [] });
  });
});
