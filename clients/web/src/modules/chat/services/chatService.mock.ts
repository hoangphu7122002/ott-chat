import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto } from '@chat/contract/api/message';
import type { ApiResult } from '@web/api';
// Relative, not `@web/...` — this file (unlike most of the module) is exercised by
// a bare `vitest run` with no `--config`, so nothing it imports at runtime can lean
// on the tsconfig-paths plugin that only `clients/web/vitest.config.ts` wires in.
import { removeMyReaction, setMyReaction } from '../model/reactions';
import type { ChatService } from './chatService';

let nextMessageId = 1;

/** A fixed id for every seeded "other side" of a conversation — never the real signed-in user. */
const SEED_OTHER_USER_ID = 'seed-alice';

function seedConversations(): ConversationDto[] {
  const createdAt = new Date().toISOString();
  return [
    { id: 'seed-direct-1', kind: 'direct', name: null, ownerId: null, createdAt },
    { id: 'seed-group-1', kind: 'group', name: 'Study group', ownerId: SEED_OTHER_USER_ID, createdAt },
  ];
}

function seedMessages(conversationId: string, currentUserId: string): MessageDto[] {
  const turns: ReadonlyArray<{ senderId: string; body: string }> = [
    { senderId: SEED_OTHER_USER_ID, body: 'Hey — are you free later?' },
    { senderId: currentUserId, body: 'Yeah, what’s up?' },
    {
      senderId: SEED_OTHER_USER_ID,
      body: 'Wanted to go over the architecture doc before the report is due.',
    },
  ];
  const now = Date.now();

  return turns.map((turn, index) => ({
    id: `seed-${conversationId}-${index + 1}`,
    conversationId,
    senderId: turn.senderId,
    kind: 'text',
    body: turn.body,
    clientMsgId: `seed-${conversationId}-${index + 1}`,
    seq: index + 1,
    createdAt: new Date(now - (turns.length - index) * 60_000).toISOString(),
  }));
}

/**
 * In-memory `ChatService` (ADR-007 §4). Seeded so the three screens have
 * something to show against `USE_MOCK_CHAT`. Two things it must get right
 * because the real service must, and the compiler alone cannot check them:
 * `sendMessage` is idempotent on `clientMsgId` (FR-3.8), and `getMessages`
 * reads backwards from a cursor (FR-3.2).
 *
 * `currentUserId` is the real signed-in user's id (from Supabase, via
 * `useAuthContext`), not a mock concept — seeded messages come from other
 * fixed ids, so "which bubble is mine" renders correctly even against the mock.
 */
export function createMockChatService(currentUserId: string): ChatService {
  const conversations = seedConversations();
  const messagesByConversation = new Map<string, MessageDto[]>(
    conversations.map((conversation) => [conversation.id, seedMessages(conversation.id, currentUserId)]),
  );

  return {
    listConversations: async (): Promise<ApiResult<readonly ConversationDto[]>> => ({
      ok: true,
      value: conversations,
    }),

    getMessages: async (conversationId, beforeSeq, limit) => {
      const all = messagesByConversation.get(conversationId) ?? [];

      // Newest first, strictly below the cursor — never an offset (FR-3.2).
      const eligible = all
        .filter((message) => beforeSeq === null || message.seq < beforeSeq)
        .sort((a, b) => b.seq - a.seq);

      const items = eligible.slice(0, limit);
      const nextBeforeSeq = eligible.length > limit ? (items.at(-1)?.seq ?? null) : null;

      return { ok: true, value: { items, nextBeforeSeq } };
    },

    sendMessage: async (conversationId, request) => {
      const list = messagesByConversation.get(conversationId) ?? [];

      const existing = list.find((candidate) => candidate.clientMsgId === request.clientMsgId);
      if (existing) return { ok: true, value: existing };

      const message: MessageDto = {
        id: `mock-${nextMessageId++}`,
        conversationId,
        senderId: currentUserId,
        kind: request.kind,
        body: request.body,
        clientMsgId: request.clientMsgId,
        seq: list.length + 1,
        createdAt: new Date().toISOString(),
      };
      list.push(message);
      messagesByConversation.set(conversationId, list);

      return { ok: true, value: message };
    },

    setReaction: async (conversationId, messageId, code) => {
      applyToMessage(messagesByConversation, conversationId, messageId, (message) => ({
        ...message,
        reactions: setMyReaction(message.reactions ?? [], code),
      }));
      return { ok: true, value: undefined };
    },

    removeReaction: async (conversationId, messageId) => {
      applyToMessage(messagesByConversation, conversationId, messageId, (message) => ({
        ...message,
        reactions: removeMyReaction(message.reactions ?? []),
      }));
      return { ok: true, value: undefined };
    },
  };
}

/**
 * Rewrites one message in place, by id — used for both reaction endpoints,
 * which is the point: they only ever touch one row, and a message not found
 * (a stale id, a wrong conversation) is silently a no-op here exactly as it
 * would be against Postgres with a `WHERE id = ...` that matched nothing.
 */
function applyToMessage(
  messagesByConversation: Map<string, MessageDto[]>,
  conversationId: string,
  messageId: string,
  update: (message: MessageDto) => MessageDto,
): void {
  const list = messagesByConversation.get(conversationId);
  if (!list) return;

  const index = list.findIndex((message) => message.id === messageId);
  if (index === -1) return;

  list[index] = update(list[index]!);
}
