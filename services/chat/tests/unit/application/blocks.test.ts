import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, type AppError, type Result } from '@ott/kernel';
import { listCommonGroups } from '@chat/application/list-common-groups.js';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import { sendMessage } from '@chat/application/send-message.js';
import type { BlockChecker } from '@chat/application/ports.js';
import { BLOCKED_REASON, blockedError } from '@chat/domain/block.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Membership } from '@chat/domain/membership.js';
import { BLOCKED_REASON as IDENTITY_BLOCKED_REASON } from '@identity/contract/api/people.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
} from '@chat/tests/unit/fakes.js';
import {
  FakeBlockChecker,
  FakeCommonGroupsReader,
  FakeFriendshipChecker,
} from '@chat/tests/unit/people-fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const clock = fixedClock(NOW);

const conversation = (id: string, kind: 'direct' | 'group', directKey: string | null): Conversation => ({
  id,
  kind: { value: kind },
  directKey,
  groupName: kind === 'group' ? { value: 'Lớp CO5185' } : null,
  avatarUrl: null,
  ownerId: kind === 'group' ? 'an' : null,
  createdAt: NOW,
  deletedAt: null,
});

const member = (conversationId: string, userId: string): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const direct = conversation('direct-1', 'direct', directKeyFor('an', 'binh'));
const group = conversation('group-1', 'group', null);

const sendPorts = (blocks: BlockChecker | undefined) => ({
  conversations: new FakeConversationRepository([direct, group]),
  memberships: new FakeMembershipRepository([
    member('direct-1', 'an'),
    member('direct-1', 'binh'),
    member('group-1', 'an'),
    member('group-1', 'binh'),
  ]),
  messages: new FakeMessageRepository(),
  blocks,
  friends: new FakeFriendshipChecker().befriend('an', 'binh'),
  clock,
});

const send = (blocks: BlockChecker | undefined, conversationId: string, senderId: string) =>
  sendMessage(sendPorts(blocks), {
    conversationId,
    senderId,
    kind: 'text',
    body: 'chào',
    clientMsgId: `${conversationId}-${senderId}`,
  });

const openPorts = (blocks: BlockChecker | undefined) => ({
  conversations: new FakeConversationRepository(),
  memberships: new FakeMembershipRepository(),
  blocks,
  friends: new FakeFriendshipChecker().befriend('an', 'binh'),
  clock,
});

const expectBlocked = (result: Result<unknown, AppError>): void => {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toEqual(blockedError());
};

describe('blockedError (D-120)', () => {
  it('is FORBIDDEN with detail.reason BLOCKED — the reason identity’s contract publishes', () => {
    expect(blockedError()).toMatchObject({ code: 'FORBIDDEN', detail: { reason: 'BLOCKED' } });
    expect(BLOCKED_REASON).toBe(IDENTITY_BLOCKED_REASON);
  });
});

describe('openDirectConversation across a block (D-120)', () => {
  it('is refused 403 BLOCKED in both directions, with the same error', async () => {
    const blocks = new FakeBlockChecker().block('binh', 'an');

    const byBlocked = await openDirectConversation(openPorts(blocks), {
      callerId: 'an',
      otherUserId: 'binh',
    });
    const byBlocker = await openDirectConversation(openPorts(blocks), {
      callerId: 'binh',
      otherUserId: 'an',
    });

    expectBlocked(byBlocked);
    expectBlocked(byBlocker);
  });

  it('creates nothing when refused', async () => {
    const ports = openPorts(new FakeBlockChecker().block('an', 'binh'));
    await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    const found = await ports.conversations.findDirectByKey(directKeyFor('an', 'binh'));
    expect(found.ok && found.value).toBeNull();
  });

  it('refuses re-opening an existing conversation too', async () => {
    const ports = openPorts(new FakeBlockChecker());
    const first = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    expect(first.ok).toBe(true);

    const blockedPorts = { ...ports, blocks: new FakeBlockChecker().block('an', 'binh') };
    expectBlocked(await openDirectConversation(blockedPorts, { callerId: 'binh', otherUserId: 'an' }));
  });

  it('fails closed when no block check is wired', async () => {
    const result = await openDirectConversation(openPorts(undefined), {
      callerId: 'an',
      otherUserId: 'binh',
    });
    expect(!result.ok && result.error.code).toBe('INTERNAL');
  });

  it('passes a check failure through', async () => {
    const down: BlockChecker = { blockedBetween: async () => err(appError(ErrorCode.Internal, 'down')) };
    const result = await openDirectConversation(openPorts(down), { callerId: 'an', otherUserId: 'binh' });
    expect(!result.ok && result.error.message).toBe('down');
  });
});

describe('sendMessage across a block (D-120)', () => {
  it('in an existing direct conversation, is refused 403 BLOCKED both ways', async () => {
    const blocks = new FakeBlockChecker().block('an', 'binh');
    expectBlocked(await send(blocks, 'direct-1', 'an'));
    expectBlocked(await send(blocks, 'direct-1', 'binh'));
  });

  it('stores nothing when refused', async () => {
    const ports = sendPorts(new FakeBlockChecker().block('an', 'binh'));
    await sendMessage(ports, {
      conversationId: 'direct-1',
      senderId: 'binh',
      kind: 'text',
      body: 'chào',
      clientMsgId: 'c1',
    });
    const history = await ports.messages.historyBefore('direct-1', null, 0, 50);
    expect(history.ok && history.value).toEqual([]);
  });

  it('goes through without a block', async () => {
    expect((await send(new FakeBlockChecker(), 'direct-1', 'an')).ok).toBe(true);
  });

  it('leaves groups unaffected, even between a blocked pair', async () => {
    const blocks = new FakeBlockChecker().block('an', 'binh');
    expect((await send(blocks, 'group-1', 'an')).ok).toBe(true);
    expect((await send(blocks, 'group-1', 'binh')).ok).toBe(true);
  });

  it('fails closed for a direct send when no block check is wired — never for a group', async () => {
    const directResult = await send(undefined, 'direct-1', 'an');
    expect(!directResult.ok && directResult.error.code).toBe('INTERNAL');
    expect((await send(undefined, 'group-1', 'an')).ok).toBe(true);
  });
});

describe('listCommonGroups (release #11 B3)', () => {
  /** The caller's own list, as `listForUser` answers it: both groups, the direct one, a deleted one. */
  const listFor = (userId: string) => {
    const deleted = { ...group, id: 'group-2', deletedAt: NOW };
    const other = { ...group, id: 'group-3' };
    const conversations = new FakeConversationRepository([direct, group, deleted, other]);
    for (const c of [direct, group, deleted, other]) conversations.seedMember(c.id, userId);
    conversations.seedSummary('group-1', null, 3);
    return conversations;
  };

  it('returns the caller’s own list entries for the common groups — summary and unread included', async () => {
    const reader = new FakeCommonGroupsReader().seed('an', 'binh', ['group-1']);

    const result = await listCommonGroups(
      { conversations: listFor('an'), commonGroups: reader },
      { userId: 'an', otherUserId: 'binh' },
    );

    expect(result.ok && result.value.map((e) => [e.conversation.id, e.unreadCount])).toEqual([
      ['group-1', 3],
    ]);
  });

  it('never lists a direct or deleted conversation, even if the reader named one', async () => {
    const reader = new FakeCommonGroupsReader().seed('an', 'binh', ['direct-1', 'group-2', 'group-1']);

    const result = await listCommonGroups(
      { conversations: listFor('an'), commonGroups: reader },
      { userId: 'an', otherUserId: 'binh' },
    );

    expect(result.ok && result.value.map((e) => e.conversation.id)).toEqual(['group-1']);
  });

  it('nothing in common is an empty list', async () => {
    const result = await listCommonGroups(
      { conversations: listFor('an'), commonGroups: new FakeCommonGroupsReader() },
      { userId: 'an', otherUserId: 'binh' },
    );
    expect(result.ok && result.value).toEqual([]);
  });

  it('asking about yourself is INVALID', async () => {
    const result = await listCommonGroups(
      { conversations: listFor('an'), commonGroups: new FakeCommonGroupsReader() },
      { userId: 'an', otherUserId: 'an' },
    );
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});
