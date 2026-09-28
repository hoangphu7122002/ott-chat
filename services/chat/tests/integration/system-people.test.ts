import { describe, expect, it } from 'vitest';
import { systemClock } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { toConversationDto } from '@chat/adapters/inbound/http/translate/dto.js';
import { addMember } from '@chat/application/add-member.js';
import { createGroup } from '@chat/application/create-group.js';
import { removeMember } from '@chat/application/remove-member.js';
import { transferOwnership } from '@chat/application/transfer-ownership.js';
import type { ConversationDto } from '@chat/contract/api/conversation.js';
import { createTestProfile, db, sql, testUserId } from './support.js';

/**
 * QA-3 — a list row whose newest message is a system line names every person
 * in it, not only the actor: `lastMessageSystemPeople`, resolved from
 * `identity.profiles` inside the one `listForUser` statement.
 */
const ports = { transaction: createTransactionRunner(db), clock: systemClock };
const conversations = createConversationRepository(db);

const rowFor = async (viewerId: string, conversationId: string): Promise<ConversationDto> => {
  const list = await conversations.listForUser(viewerId);
  if (!list.ok) throw new Error(list.error.message);
  const entry = list.value.find((e) => e.conversation.id === conversationId);
  if (entry === undefined) throw new Error('row not listed');
  return toConversationDto(entry);
};

const byId = (people: ConversationDto['lastMessageSystemPeople']) =>
  Object.fromEntries((people ?? []).map((p) => [p.id, p.displayName]));

const group = async (ownerId: string, memberIds: string[]) => {
  const created = await createGroup(ports, { ownerId, name: 'g', memberIds });
  if (!created.ok) throw new Error(created.error.message);
  return created.value.id;
};

describe('lastMessageSystemPeople (QA-3)', () => {
  it('member_removed: names the actor and the removed user, who is no longer a member', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const ari = await createTestProfile({ displayName: 'Ari' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const id = await group(olin.id, [ari.id, bix.id]);
    expect(
      (await removeMember(ports, { conversationId: id, callerId: olin.id, targetUserId: ari.id })).ok,
    ).toBe(true);

    const row = await rowFor(bix.id, id);
    expect(row.lastMessageSystem).toEqual({ type: 'member_removed', actorId: olin.id, userId: ari.id });
    expect(byId(row.lastMessageSystemPeople)).toEqual({ [olin.id]: 'Olin', [ari.id]: 'Ari' });
  });

  it('members_added with several users: names every one of them, and the actor', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const cyd = await createTestProfile({ displayName: 'Cyd' });
    const dee = await createTestProfile({ displayName: 'Dee' });
    const id = await group(olin.id, [bix.id]);
    // One event naming several users, as the contract allows.
    const written = await createMessageRepository(db).appendSystem(
      id,
      { type: 'members_added', actorId: olin.id, userIds: [cyd.id, dee.id] },
      new Date(),
    );
    expect(written.ok).toBe(true);

    const row = await rowFor(bix.id, id);
    expect(byId(row.lastMessageSystemPeople)).toEqual({
      [olin.id]: 'Olin',
      [cyd.id]: 'Cyd',
      [dee.id]: 'Dee',
    });
  });

  it('members_added through the use case: the added user sees themself named on their own row', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const cyd = await createTestProfile({ displayName: 'Cyd' });
    const id = await group(olin.id, []);
    expect((await addMember(ports, { conversationId: id, callerId: olin.id, targetUserId: cyd.id })).ok).toBe(
      true,
    );

    const row = await rowFor(cyd.id, id);
    expect(row.lastMessageSystem?.type).toBe('members_added');
    expect(byId(row.lastMessageSystemPeople)).toEqual({ [olin.id]: 'Olin', [cyd.id]: 'Cyd' });
  });

  it('owner_transferred: names the new owner, on the old owner’s row too', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const id = await group(olin.id, [bix.id]);
    expect(
      (await transferOwnership(ports, { conversationId: id, callerId: olin.id, newOwnerId: bix.id })).ok,
    ).toBe(true);

    for (const viewer of [olin.id, bix.id]) {
      const row = await rowFor(viewer, id);
      expect(row.lastMessageSystem).toEqual({ type: 'owner_transferred', actorId: olin.id, userId: bix.id });
      expect(byId(row.lastMessageSystemPeople)).toEqual({ [olin.id]: 'Olin', [bix.id]: 'Bix' });
    }
  });

  it('names are current: a rename after the fact shows on the row (FR-1.3)', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const ari = await createTestProfile({ displayName: 'Ari' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const id = await group(olin.id, [ari.id, bix.id]);
    await removeMember(ports, { conversationId: id, callerId: olin.id, targetUserId: ari.id });
    await sql`update identity.profiles set display_name = 'Ari Renamed' where id = ${ari.id}`;

    expect(byId((await rowFor(bix.id, id)).lastMessageSystemPeople)[ari.id]).toBe('Ari Renamed');
  });

  it('an id with no profile row is absent, and the row still lists', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const ghost = testUserId();
    const id = await group(olin.id, [bix.id]);
    await createMessageRepository(db).appendSystem(
      id,
      { type: 'members_added', actorId: olin.id, userIds: [ghost, 'not-a-uuid'] },
      new Date(),
    );

    const row = await rowFor(bix.id, id);
    expect(byId(row.lastMessageSystemPeople)).toEqual({ [olin.id]: 'Olin' });
  });

  it('is absent when the newest message is not a system one', async () => {
    const olin = await createTestProfile({ displayName: 'Olin' });
    const bix = await createTestProfile({ displayName: 'Bix' });
    const id = await group(olin.id, [bix.id]);
    await sql`insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
              values (gen_random_uuid(), ${id}, ${olin.id}, 'text', 'hi', gen_random_uuid())`;

    const row = await rowFor(bix.id, id);
    expect(row).not.toHaveProperty('lastMessageSystem');
    expect(row).not.toHaveProperty('lastMessageSystemPeople');
  });
});
