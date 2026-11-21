import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  setTestPrivacy,
  softDeleteTestMember,
  sql,
} from './support.js';

const enrich = createEventEnricher(db);

const messageSent = (
  conversationId: string,
  messageId: string,
  senderId: string,
  extra: Partial<MessageSentEvent> = {},
): ChatEvent => ({
  type: 'MessageSent',
  eventId: uuidv7(),
  occurredAt: new Date().toISOString(),
  messageId,
  conversationId,
  senderId,
  kind: 'text',
  preview: 'hi',
  ...extra,
});

const reactionAdded = (
  conversationId: string,
  messageId: string,
  reactorId: string,
  recipientId = reactorId,
): ChatEvent => ({
  type: 'ReactionAdded',
  eventId: uuidv7(),
  occurredAt: new Date().toISOString(),
  messageId,
  conversationId,
  reactorId,
  recipientId,
  reaction: 'heart',
});

describe('event enricher (D-129)', () => {
  it('MessageSent gets the message DTO with the sender name from chat.users, and current members only', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Ada Sender' });
    const other = await createTestProfile();
    const departed = await createTestProfile();
    await addTestMember(conversationId, sender.id);
    await addTestMember(conversationId, other.id);
    await addTestMember(conversationId, departed.id);
    await softDeleteTestMember(conversationId, departed.id);
    const message = await createTestMessage(conversationId, { senderId: sender.id, body: 'xin chào' });

    const result = await enrich(messageSent(conversationId, message.id, sender.id));

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'MessageSent') return;
    expect(result.value.message).toMatchObject({
      id: message.id,
      conversationId,
      senderId: sender.id,
      senderDisplayName: 'Ada Sender',
      body: 'xin chào',
    });
    expect([...(result.value.memberIds ?? [])].sort()).toEqual([sender.id, other.id].sort());
  });

  it('a sender chat has no user row for gets a null name, not a failure', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const message = await createTestMessage(conversationId);

    const result = await enrich(messageSent(conversationId, message.id, uuidv7()));

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'MessageSent') return;
    expect(result.value.message?.senderDisplayName).toBeNull();
  });

  it('a deleted message has no `message`, but memberIds are still there', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const member = await createTestProfile();
    await addTestMember(conversationId, member.id);
    const message = await createTestMessage(conversationId, { senderId: member.id });
    await sql`update chat.messages set deleted_at = now() where id = ${message.id}`;

    const result = await enrich(messageSent(conversationId, message.id, member.id));

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'MessageSent') return;
    expect(result.value.message).toBeUndefined();
    expect(result.value.memberIds).toEqual([member.id]);
  });

  it('ReactionAdded gets every reaction on the message and the current members', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const [one, two] = [uuidv7(), uuidv7()];
    await addTestMember(conversationId, one);
    await addTestMember(conversationId, two);
    const message = await createTestMessage(conversationId, { senderId: one });
    await sql`insert into chat.reactions (message_id, user_id, reaction) values (${message.id}, ${one}, 'heart')`;
    await sql`insert into chat.reactions (message_id, user_id, reaction) values (${message.id}, ${two}, 'thumbs_up')`;

    const result = await enrich(reactionAdded(conversationId, message.id, two));

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'ReactionAdded') return;
    expect([...(result.value.reactions ?? [])].sort((a, b) => a.userId.localeCompare(b.userId))).toEqual(
      [
        { userId: one, code: 'heart' },
        { userId: two, code: 'thumbs_up' },
      ].sort((a, b) => a.userId.localeCompare(b.userId)),
    );
    expect([...(result.value.memberIds ?? [])].sort()).toEqual([one, two].sort());
  });

  it('ReactionRemoved with no reactions left carries an empty list, not an absent one', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const member = uuidv7();
    await addTestMember(conversationId, member);
    const message = await createTestMessage(conversationId, { senderId: member });
    const event: ChatEvent = {
      type: 'ReactionRemoved',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      messageId: message.id,
      conversationId,
      reactorId: member,
      recipientId: member,
    };

    const result = await enrich(event);

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'ReactionRemoved') return;
    expect(result.value.reactions).toEqual([]);
    expect(result.value.memberIds).toEqual([member]);
  });

  it('ReadAdvanced gets the current members only, and no reactions', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const [reader, other, departed] = [uuidv7(), uuidv7(), uuidv7()];
    await addTestMember(conversationId, reader);
    await addTestMember(conversationId, other);
    await addTestMember(conversationId, departed);
    await softDeleteTestMember(conversationId, departed);
    const event: ChatEvent = {
      type: 'ReadAdvanced',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      conversationId,
      readerId: reader,
      lastReadSeq: 4,
    };

    const result = await enrich(event);

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'ReadAdvanced') return;
    expect([...(result.value.memberIds ?? [])].sort()).toEqual([reader, other].sort());
    expect(result.value.lastReadSeq).toBe(4);
    expect('reactions' in result.value).toBe(false);
  });

  it('DeliveredAdvanced gets the current members only (D-163, D-165), and nothing else', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const [acker, other, departed] = [uuidv7(), uuidv7(), uuidv7()];
    await addTestMember(conversationId, acker);
    await addTestMember(conversationId, other);
    await addTestMember(conversationId, departed);
    await softDeleteTestMember(conversationId, departed);
    const event: ChatEvent = {
      type: 'DeliveredAdvanced',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      conversationId,
      userId: acker,
      lastDeliveredSeq: 4,
    };

    const result = await enrich(event);

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.type !== 'DeliveredAdvanced') return;
    expect([...(result.value.memberIds ?? [])].sort()).toEqual([acker, other].sort());
    expect(result.value.lastDeliveredSeq).toBe(4);
    expect('reactions' in result.value).toBe(false);
  });

  // FR-3.9, D-173 — the cursor is recorded; who is told is decided here.
  describe('ReadAdvanced audience under read-receipt privacy', () => {
    const readEvent = (conversationId: string, readerId: string): ChatEvent => ({
      type: 'ReadAdvanced',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      conversationId,
      readerId,
      lastReadSeq: 4,
    });
    const audience = async (conversationId: string, readerId: string) => {
      const result = await enrich(readEvent(conversationId, readerId));
      if (!result.ok || result.value.type !== 'ReadAdvanced') throw new Error('not enriched');
      return [...(result.value.memberIds ?? [])].sort();
    };

    it('leaves out a member who turned receipts off', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const [reader, shares, hides] = [
        await createTestProfile(),
        await createTestProfile(),
        await createTestProfile(),
      ];
      for (const user of [reader, shares, hides]) await addTestMember(conversationId, user.id);
      await setTestPrivacy(hides.id, { showReadReceipts: false });

      expect(await audience(conversationId, reader.id)).toEqual([reader.id, shares.id].sort());
    });

    it('is only the reader’s own devices when the reader turned receipts off', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const [reader, other] = [await createTestProfile(), await createTestProfile()];
      await addTestMember(conversationId, reader.id);
      await addTestMember(conversationId, other.id);
      await setTestPrivacy(reader.id, { showReadReceipts: false });

      expect(await audience(conversationId, reader.id)).toEqual([reader.id]);
    });

    it('never filters DeliveredAdvanced: Sent and Delivered stay visible', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const [acker, other] = [await createTestProfile(), await createTestProfile()];
      await addTestMember(conversationId, acker.id);
      await addTestMember(conversationId, other.id);
      await setTestPrivacy(acker.id, { showReadReceipts: false });
      await setTestPrivacy(other.id, { showReadReceipts: false });

      const result = await enrich({
        type: 'DeliveredAdvanced',
        eventId: uuidv7(),
        occurredAt: new Date().toISOString(),
        conversationId,
        userId: acker.id,
        lastDeliveredSeq: 2,
      });
      if (!result.ok || result.value.type !== 'DeliveredAdvanced') throw new Error('not enriched');
      expect([...(result.value.memberIds ?? [])].sort()).toEqual([acker.id, other.id].sort());
    });
  });
  // D-189 — the phone-notification audience is decided where mutes and blocks live.
  describe('MessageSent push audience (D-189)', () => {
    it('names the sender and leaves out the sender, a muted member and a member blocked with the sender', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const sender = await createTestProfile({ displayName: 'Ada Sender' });
      const [plain, muted, blockedBySender, blocker] = [
        await createTestProfile(),
        await createTestProfile(),
        await createTestProfile(),
        await createTestProfile(),
      ];
      for (const user of [sender, plain, muted, blockedBySender, blocker]) {
        await addTestMember(conversationId, user.id);
      }
      await sql`update chat.conversation_members set muted_at = now() where conversation_id = ${conversationId} and user_id = ${muted.id}`;
      await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${sender.id}, ${blockedBySender.id}, now()), (${blocker.id}, ${sender.id}, now())`;
      const message = await createTestMessage(conversationId, { senderId: sender.id, body: 'hi' });

      const result = await enrich(messageSent(conversationId, message.id, sender.id));

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushAudienceIds).toEqual([plain.id]);
      expect(result.value.senderName).toBe('Ada Sender');
    });

    it('a block that has ended no longer silences the push', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const [sender, other] = [await createTestProfile(), await createTestProfile()];
      await addTestMember(conversationId, sender.id);
      await addTestMember(conversationId, other.id);
      await sql`insert into chat.blocks (blocker_id, blocked_id, source_at, deleted_at) values (${other.id}, ${sender.id}, now(), now())`;
      const message = await createTestMessage(conversationId, { senderId: sender.id });

      const result = await enrich(messageSent(conversationId, message.id, sender.id));

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushAudienceIds).toEqual([other.id]);
    });
  });

  // D-193, FR-8.7 — the other push types are decided here for the same reason.
  describe('push types (D-193)', () => {
    it('a mention reaches a member who muted the GROUP, but not one who is blocked with the sender', async () => {
      const { id: conversationId } = await createTestGroupConversation({ name: 'Team' });
      const sender = await createTestProfile();
      const [mutedMentioned, blockedMentioned, plain] = [
        await createTestProfile(),
        await createTestProfile(),
        await createTestProfile(),
      ];
      for (const user of [sender, mutedMentioned, blockedMentioned, plain]) {
        await addTestMember(conversationId, user.id);
      }
      await sql`update chat.conversation_members set muted_at = now() where conversation_id = ${conversationId} and user_id = ${mutedMentioned.id}`;
      await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${blockedMentioned.id}, ${sender.id}, now())`;
      const message = await createTestMessage(conversationId, { senderId: sender.id });

      const result = await enrich(
        messageSent(conversationId, message.id, sender.id, {
          mentionedUserIds: [mutedMentioned.id, blockedMentioned.id],
        }),
      );

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushMentionIds).toEqual([mutedMentioned.id]);
      expect(result.value.pushAudienceIds).toEqual([plain.id]);
    });

    it('a mention in a muted DIRECT conversation does not get through', async () => {
      const { id: conversationId } = await createTestDirectConversation();
      const [sender, other] = [await createTestProfile(), await createTestProfile()];
      await addTestMember(conversationId, sender.id);
      await addTestMember(conversationId, other.id);
      await sql`update chat.conversation_members set muted_at = now() where conversation_id = ${conversationId} and user_id = ${other.id}`;
      const message = await createTestMessage(conversationId, { senderId: sender.id });

      const result = await enrich(
        messageSent(conversationId, message.id, sender.id, { mentionedUserIds: [other.id] }),
      );

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushMentionIds).toBeUndefined();
    });

    it('a members_added system message names who was added, the actor and the group', async () => {
      const { id: conversationId } = await createTestGroupConversation({ name: 'Team' });
      const [actor, added, existing] = [
        await createTestProfile({ displayName: 'Ada Actor' }),
        await createTestProfile(),
        await createTestProfile(),
      ];
      for (const user of [actor, added, existing]) await addTestMember(conversationId, user.id);
      const written = await createMessageRepository(db).appendSystem(
        conversationId,
        { type: 'members_added', actorId: actor.id, userIds: [added.id] },
        new Date(),
      );
      if (!written.ok) throw new Error(written.error.message);

      const result = await enrich(
        messageSent(conversationId, written.value.id, actor.id, { kind: 'system', preview: '' }),
      );

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushGroupAddedIds).toEqual([added.id]);
      expect(result.value.conversationName).toBe('Team');
      expect(result.value.senderName).toBe('Ada Actor');
      expect(result.value.pushAudienceIds).toBeUndefined();
    });

    it('a system message that adds nobody (a rename) carries no group-added audience', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const actor = await createTestProfile();
      await addTestMember(conversationId, actor.id);
      const written = await createMessageRepository(db).appendSystem(
        conversationId,
        { type: 'renamed', actorId: actor.id, name: 'New' },
        new Date(),
      );
      if (!written.ok) throw new Error(written.error.message);

      const result = await enrich(
        messageSent(conversationId, written.value.id, actor.id, { kind: 'system', preview: '' }),
      );

      if (!result.ok || result.value.type !== 'MessageSent') throw new Error('not enriched');
      expect(result.value.pushGroupAddedIds).toBeUndefined();
    });

    it('a reaction is pushed to the message owner, named by the reactor, unless muted or blocked', async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const [owner, reactor] = [await createTestProfile(), await createTestProfile({ displayName: 'Rae' })];
      await addTestMember(conversationId, owner.id);
      await addTestMember(conversationId, reactor.id);
      const message = await createTestMessage(conversationId, { senderId: owner.id });
      const event = reactionAdded(conversationId, message.id, reactor.id, owner.id);

      const open = await enrich(event);
      if (!open.ok || open.value.type !== 'ReactionAdded') throw new Error('not enriched');
      expect(open.value.pushAudienceIds).toEqual([owner.id]);
      expect(open.value.reactorName).toBe('Rae');

      await sql`update chat.conversation_members set muted_at = now() where conversation_id = ${conversationId} and user_id = ${owner.id}`;
      const muted = await enrich(event);
      if (!muted.ok || muted.value.type !== 'ReactionAdded') throw new Error('not enriched');
      expect(muted.value.pushAudienceIds).toEqual([]);

      await sql`update chat.conversation_members set muted_at = null where conversation_id = ${conversationId} and user_id = ${owner.id}`;
      await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${owner.id}, ${reactor.id}, now())`;
      const blocked = await enrich(event);
      if (!blocked.ok || blocked.value.type !== 'ReactionAdded') throw new Error('not enriched');
      expect(blocked.value.pushAudienceIds).toEqual([]);
    });
  });
});
