// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/storage/resetClientState.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import type { SentMessage } from '@web/modules/chat/model/types';
import { createMemoryClientStorage } from '@web/shared/storage/clientStorage';
import type { ClientStorage } from '@web/shared/storage/clientStorage';
import { resetClientState } from '@web/shared/storage/resetClientState';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import { useReadStateStore } from '@web/stores/readStateStore';

const conversation: ConversationDto = {
  id: 'c1',
  kind: 'group',
  name: "An's group",
  avatarUrl: null,
  ownerId: 'u1',
  createdAt: '2026-09-28T00:00:00.000Z',
  unreadCount: 2,
  peerUserId: null,
  peerDisplayName: null,
};

const message: SentMessage = {
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  kind: 'text',
  body: 'only An should ever see this',
  clientMsgId: 'client-1',
  seq: 1,
  createdAt: '2026-09-28T00:00:00.000Z',
};

const member: MemberDto = { userId: 'u1', displayName: 'An', role: 'owner', joinedAtSeq: 0, lastReadSeq: 1 };

/** What user An's session leaves behind in memory. */
function signedInAsAn(): QueryClient {
  useConversationsStore.getState().setConversations([conversation]);
  useMessagesStore.getState().mergeMessages('c1', [message]);
  useReadStateStore.getState().setMembers('c1', [member]);
  const queryClient = new QueryClient();
  queryClient.setQueryData(['profile', 'me'], { displayName: 'An' });
  return queryClient;
}

function expectNothingLeft(queryClient: QueryClient) {
  expect(useConversationsStore.getState().conversations).toEqual([]);
  // Not loaded: the next user's list screen says "Loading…", never "no conversations".
  expect(useConversationsStore.getState().loaded).toBe(false);
  expect(useMessagesStore.getState().byConversation).toEqual({});
  expect(useReadStateStore.getState().membersByConversation).toEqual({});
  expect(queryClient.getQueryCache().getAll()).toEqual([]);
}

describe('resetClientState (D-119, release #10 T5)', () => {
  beforeEach(() => {
    useConversationsStore.getState().reset();
    useMessagesStore.getState().reset();
    useReadStateStore.getState().reset();
  });

  it("after sign-out the stores no longer hold the previous user's conversation list (the bug before D-119)", async () => {
    const queryClient = signedInAsAn();
    expect(useConversationsStore.getState().conversations).toHaveLength(1);

    await resetClientState(null, queryClient);

    expectNothingLeft(queryClient);
  });

  it("wipes the user's storage", async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations([conversation]);
    await storage.query.setItem('tanstack-query', '{}');
    const queryClient = signedInAsAn();

    await resetClientState(storage, queryClient);

    expect((await storage.chat.load()).conversations).toBeNull();
    expect(await storage.query.getItem('tanstack-query')).toBeNull();
    expectNothingLeft(queryClient);
  });

  it('does not resolve until the wipe has finished', async () => {
    let finishWipe = () => {};
    let wiped = false;
    const storage: ClientStorage = {
      ...createMemoryClientStorage(),
      wipe: () =>
        new Promise<void>((resolve) => {
          finishWipe = () => {
            wiped = true;
            resolve();
          };
        }),
    };
    let resolved = false;
    const done = resetClientState(storage, signedInAsAn()).then(() => {
      resolved = true;
    });

    await Promise.resolve();
    expect(resolved).toBe(false);

    finishWipe();
    await done;
    expect(wiped).toBe(true);
  });

  it('resets memory even when the wipe fails, and still reports the failure', async () => {
    const storage: ClientStorage = {
      ...createMemoryClientStorage(),
      wipe: () => Promise.reject(new Error('blocked')),
    };
    const queryClient = signedInAsAn();

    await expect(resetClientState(storage, queryClient)).rejects.toThrow('blocked');

    expectNothingLeft(queryClient);
  });
});
