import { describe, expect, it } from 'vitest';
import { ok, type AppError, type Result } from '@ott/kernel';
import { logCall } from '@chat/application/log-call.js';
import type { BlockChecker } from '@chat/application/ports.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  groupChangePorts,
  systemMessages,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const CALL_ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';

const direct: Conversation = {
  id: 'convo-1',
  kind: { value: 'direct' },
  directKey: directKeyFor('an', 'binh'),
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
};
const group: Conversation = { ...direct, id: 'group-1', kind: { value: 'group' }, directKey: null };

const member = (conversationId: string, userId: string): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const blocksNobody: BlockChecker = { blockedBetween: async () => ok(false) };
const blocksEveryone: BlockChecker = {
  blockedBetween: async (): Promise<Result<boolean, AppError>> => ok(true),
};

const setup = (blocks: BlockChecker = blocksNobody) => {
  const conversations = new FakeConversationRepository([direct, group]);
  const memberships = new FakeMembershipRepository([
    member('convo-1', 'an'),
    member('convo-1', 'binh'),
    member('group-1', 'an'),
  ]);
  const messages = new FakeMessageRepository();
  const ports = { ...groupChangePorts({ conversations, memberships, messages }), blocks };
  const input = {
    conversationId: 'convo-1',
    callerId: 'an',
    callId: CALL_ID,
    media: 'voice' as const,
    outcome: 'completed' as const,
    durationSec: 192,
  };
  return { ports, messages, input };
};

describe('logCall (FR-14.2, D-153)', () => {
  it('writes one call_ended system message, by the caller', async () => {
    const { ports, messages, input } = setup();

    const result = await logCall(ports, input);

    expect(result.ok).toBe(true);
    expect(systemMessages(messages)).toHaveLength(1);
    expect(systemMessages(messages)[0]?.system).toEqual({
      type: 'call_ended',
      actorId: 'an',
      callId: CALL_ID,
      media: 'voice',
      outcome: 'completed',
      durationSec: 192,
    });
  });

  it('is idempotent on callId: a retry writes nothing', async () => {
    const { ports, messages, input } = setup();
    await logCall(ports, input);
    const again = await logCall(ports, { ...input, outcome: 'missed', durationSec: 0 });

    expect(again.ok).toBe(true);
    expect(systemMessages(messages)).toHaveLength(1);
    expect(systemMessages(messages)[0]?.system).toMatchObject({ outcome: 'completed' });
  });

  it('a call that did not complete has no length, whatever the client sent', async () => {
    const { ports, messages, input } = setup();
    await logCall(ports, { ...input, outcome: 'missed', durationSec: 55 });
    expect(systemMessages(messages)[0]?.system).toMatchObject({ outcome: 'missed', durationSec: 0 });
  });

  it('refuses a group, a non-member, a bad id and an absurd length', async () => {
    const { ports, messages, input } = setup();
    expect((await logCall(ports, { ...input, conversationId: 'group-1' })).ok).toBe(false);
    expect((await logCall(ports, { ...input, callerId: 'chi' })).ok).toBe(false);
    expect((await logCall(ports, { ...input, callId: 'not-a-uuid' })).ok).toBe(false);
    expect((await logCall(ports, { ...input, durationSec: 999_999 })).ok).toBe(false);
    expect((await logCall(ports, { ...input, durationSec: -1 })).ok).toBe(false);
    expect(systemMessages(messages)).toHaveLength(0);
  });

  it('refuses across a block (D-120)', async () => {
    const { ports, messages, input } = setup(blocksEveryone);
    const result = await logCall(ports, input);
    expect(result.ok).toBe(false);
    expect(systemMessages(messages)).toHaveLength(0);
  });
});
