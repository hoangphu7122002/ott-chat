import { MEDIA_URL_TTL_SECONDS, mediaKeyPrefix } from '@chat/contract/api/media';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto, ReactionSummaryDto } from '@chat/contract/api/message';
import type { ApiResult } from '@web/api';
import type { ChatService } from './chatService';

let nextMessageId = 1;

/** A fixed id for every seeded "other side" of a conversation — never the real signed-in user. */
const SEED_OTHER_USER_ID = 'seed-alice';

function seedConversations(): ConversationDto[] {
  const createdAt = new Date().toISOString();
  return [
    {
      id: 'seed-direct-1',
      kind: 'direct',
      name: null,
      avatarUrl: null,
      ownerId: null,
      createdAt,
      unreadCount: 0,
      peerUserId: SEED_OTHER_USER_ID,
      peerDisplayName: 'Alice',
    },
    {
      id: 'seed-group-1',
      kind: 'group',
      name: 'Study group',
      avatarUrl: null,
      ownerId: SEED_OTHER_USER_ID,
      createdAt,
      unreadCount: 1,
      peerUserId: null,
      peerDisplayName: null,
    },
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
  /** The caller's own read mark, per conversation — monotonic, like the real store. */
  const readMarks = new Map<string, number>();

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

    // The mock has no change counter, so it reports new messages only — a
    // retraction or reaction made here never reaches another tab through it.
    sync: async (since, limit) => {
      const newer = [...messagesByConversation.values()]
        .flat()
        .filter((message) => message.seq > since)
        .sort((a, b) => a.seq - b.seq);
      const items = newer.slice(0, limit);
      return {
        ok: true,
        value: { items, nextSince: items.at(-1)?.seq ?? since, hasMore: newer.length > limit },
      };
    },

    openDirectConversation: async (userId) => {
      const existing = conversations.find((c) => c.kind === 'direct' && c.peerUserId === userId);
      if (existing) return { ok: true, value: existing };
      const opened: ConversationDto = {
        id: `mock-direct-${userId}`,
        kind: 'direct',
        name: null,
        avatarUrl: null,
        ownerId: null,
        createdAt: new Date().toISOString(),
        unreadCount: 0,
        peerUserId: userId,
        peerDisplayName: null,
      };
      conversations.push(opened);
      messagesByConversation.set(opened.id, []);
      return { ok: true, value: opened };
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
        reactions: setMine(message.reactions ?? [], code),
      }));
      return { ok: true, value: undefined };
    },

    removeReaction: async (conversationId, messageId) => {
      applyToMessage(messagesByConversation, conversationId, messageId, (message) => ({
        ...message,
        reactions: clearMine(message.reactions ?? []),
      }));
      return { ok: true, value: undefined };
    },

    // Same rules as the server: sender only, idempotent, the row and its `seq` stay.
    retractMessage: async (conversationId, messageId): Promise<ApiResult<MessageDto>> => {
      const message = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (!message) return { ok: false, error: { code: 'NOT_FOUND', message: 'message not found' } };
      if (message.senderId !== currentUserId) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'only the sender may retract' } };
      }
      const retractedAt = message.retractedAt ?? new Date().toISOString();
      applyToMessage(messagesByConversation, conversationId, messageId, (m) => ({
        ...m,
        body: '',
        retractedAt,
      }));
      return { ok: true, value: { ...message, body: '', retractedAt } };
    },

    // --- release #6: media (ticket #45) ---

    // Stateless on purpose — nothing here is stored in `messagesByConversation`,
    // so a second `createMockChatService(...)` instance (Composer holds its own,
    // via `useChatService()`, purely for these two calls — see Composer.tsx)
    // answers identically rather than drifting from the one `useSendMessage`
    // holds. A mock `url` under `mock://` so `media/upload.ts` never mistakes it
    // for a real endpoint if it is ever called in mock mode by accident.
    getMediaUploadUrl: async (
      _conversationId,
      request: MediaUploadUrlRequest,
    ): Promise<ApiResult<MediaUploadUrlResponse>> => {
      const key = `${mediaKeyPrefix(currentUserId)}${crypto.randomUUID()}`;
      return {
        ok: true,
        value: { url: `mock://upload/${key}`, fields: { key, 'Content-Type': request.contentType }, key },
      };
    },

    getMediaViewUrl: async (_conversationId, key): Promise<ApiResult<MediaViewUrlResponse>> => ({
      ok: true,
      value: {
        url: `mock://view/${key}`,
        expiresAt: new Date(Date.now() + MEDIA_URL_TTL_SECONDS.view * 1000).toISOString(),
      },
    }),

    // --- release #7: read state (FR-3.7, FR-9.2) ---

    // Monotonic, the same guarantee the real store gives with `greatest()` —
    // a mock that let the mark go backwards would make a debounce bug in the
    // caller look correct here and fail only against the deployed stack.
    markRead: async (conversationId, seq) => {
      readMarks.set(conversationId, Math.max(readMarks.get(conversationId) ?? 0, seq));
      return { ok: true, value: undefined };
    },

    listMembers: async (conversationId) => ({
      ok: true,
      value: {
        items: [
          {
            userId: currentUserId,
            displayName: 'You',
            role: 'owner',
            joinedAtSeq: 0,
            lastReadSeq: readMarks.get(conversationId) ?? 0,
          },
          {
            userId: SEED_OTHER_USER_ID,
            displayName: 'Alice',
            role: 'member',
            joinedAtSeq: 0,
            lastReadSeq: 1,
          },
        ],
      },
    }),

    // --- release #7: presence (FR-3.4, D-10) ---

    // The seeded other user is always online so the dot has something to show;
    // anyone else is offline. A mock that returned `true` for everyone would
    // hide a wrong id being passed in.
    getPresence: async (userId) => ({
      ok: true,
      value: { userId, online: userId === SEED_OTHER_USER_ID },
    }),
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

/**
 * The same aggregate math as `model/reactions.ts`'s `setMyReaction` /
 * `removeMyReaction` — the *server's* side of it, simulated here rather than
 * imported from there. That file is reached from `chatService.mock.test.ts`,
 * which this whole module runs under (a bare `vitest run`, no `--config`,
 * same as `merge.test.ts`); a value import of `@web/modules/chat/model/...`
 * cannot resolve in that mode (no tsconfig-paths plugin outside
 * `clients/web/vitest.config.ts`, and that config's `include` does not cover
 * this file either — issue #24, out of this ticket's scope), and a relative
 * `../model/...` import is rejected by `no-restricted-imports` regardless.
 * Small enough (upsert-by-code, one row per caller) that duplicating it here
 * is cheaper than resolving that gap as part of this ticket.
 */
function setMine(current: readonly ReactionSummaryDto[], code: string): readonly ReactionSummaryDto[] {
  const withoutMine = clearMine(current);
  const existing = withoutMine.find((reaction) => reaction.code === code);

  if (existing) {
    return withoutMine.map((reaction) =>
      reaction.code === code ? { ...reaction, count: reaction.count + 1, mine: true } : reaction,
    );
  }

  return [...withoutMine, { code, count: 1, mine: true }];
}

function clearMine(current: readonly ReactionSummaryDto[]): readonly ReactionSummaryDto[] {
  const mine = current.find((reaction) => reaction.mine);
  if (!mine) return current;

  return current
    .map((reaction) =>
      reaction.code === mine.code ? { ...reaction, count: reaction.count - 1, mine: false } : reaction,
    )
    .filter((reaction) => reaction.count > 0);
}
