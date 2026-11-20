import { MEDIA_URL_TTL_SECONDS, mediaKeyPrefix } from '@chat/contract/api/media';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';
import { EDIT_WINDOW_MS } from '@chat/contract/api/message';
import type { MessageDto, ReactionSummaryDto, ReplyToDto } from '@chat/contract/api/message';
import { isPollClosed, POLL_LIMITS, tallyPoll } from '@chat/contract/api/poll';
import type { CreatePollRequest, PollDto } from '@chat/contract/api/poll';
import type { SystemEventDto } from '@chat/contract/api/system-event';
import type { MediaGalleryKind } from '@chat/contract/api/conversation-browse';
import type {
  AskAiRequest,
  AskAiResponse,
  SummarizeConversationRequest,
  SummarizeConversationResponse,
  TranslateMessageRequest,
  TranslateMessageResponse,
} from '@chat/contract/api/ai';
import { ErrorCode } from '@ott/kernel';
import type { ApiResult } from '@web/api';
import type { ChatService } from './chatService';

let nextMessageId = 1;

/** A fixed id for every seeded "other side" of a conversation — never the real signed-in user. */
const SEED_OTHER_USER_ID = 'seed-alice';
/**
 * What identity would answer for `SEED_OTHER_USER_ID` (T10). A direct
 * conversation is named by whoever the other person is, and a group thread
 * labels each run with its sender — so the mock has to know one name, or the
 * screens it exists to build show a UUID and prove nothing.
 */
const SEED_OTHER_USER_NAME = 'Nguyễn Hoàng An';
const SEED_CURRENT_USER_NAME = 'Bạn';

/**
 * Everyone the mock knows by name (T0b). The same ids the people mock
 * (`@web/modules/people`) seeds, so "profile -> groups in common -> add to
 * group" reads as one set of people across both mocks.
 */
export const MOCK_PEOPLE: Readonly<Record<string, string>> = {
  [SEED_OTHER_USER_ID]: SEED_OTHER_USER_NAME,
  'seed-departed': 'Trần Thị Bình',
  'seed-cuong': 'Lê Văn Cường',
  'seed-dung': 'Phạm Thị Dung',
  'seed-em': 'Võ Minh Em',
};

function seedConversations(currentUserId: string): ConversationDto[] {
  const createdAt = new Date().toISOString();
  // The list summary the real `GET /conversations` now carries (release #8, T6).
  // `seedMessages` below builds three turns a minute apart ending with one from
  // the other side, so the preview, its timestamp and its sender are that turn —
  // the mock has to agree with itself or the list and the thread disagree on
  // screen. Newest first, which is the order the real statement returns.
  const lastTurnAt = new Date(Date.now() - 60_000).toISOString();
  return [
    {
      id: 'seed-direct-1',
      kind: 'direct',
      name: null,
      avatarUrl: null,
      ownerId: null,
      createdAt,
      lastMessageAt: lastTurnAt,
      lastMessagePreview: 'Wanted to go over the architecture doc before the report is due.',
      lastMessageSenderId: SEED_OTHER_USER_ID,
      lastMessageSenderDisplayName: SEED_OTHER_USER_NAME,
      unreadCount: 2,
      // A direct conversation has no name; its title is the other member (T10).
      peerUserId: SEED_OTHER_USER_ID,
      peerDisplayName: SEED_OTHER_USER_NAME,
    },
    {
      id: 'seed-group-1',
      kind: 'group',
      name: 'Study group',
      avatarUrl: null,
      // The caller owns the seeded group, so rename / add / remove / transfer
      // can all be driven against the mock (and `listMembers` agrees).
      ownerId: currentUserId,
      createdAt,
      lastMessageAt: lastTurnAt,
      lastMessagePreview: 'Wanted to go over the architecture doc before the report is due.',
      lastMessageSenderId: SEED_OTHER_USER_ID,
      lastMessageSenderDisplayName: SEED_OTHER_USER_NAME,
      unreadCount: 0,
      // A group is named by `name`, so it has no peer — both `null`, always.
      peerUserId: null,
      peerDisplayName: null,
    },
  ];
}

/** Marks a mock voice upload's key; see `getMediaViewUrl`. */
const MOCK_AUDIO_SUFFIX = '.audio';

/** One second of 8 kHz mono silence, so a voice bubble built against the mock has something to play. */
function silentWavDataUrl(): string {
  const samples = 8000;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i += 1) bytes[offset + i] = value.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit
  text(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8-bit PCM silence is the midpoint
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/**
 * A few attachments before the text turns, so the shared-media panel (C4) has
 * something in every tab against the mock. Group only; the direct
 * conversation keeps its three turns.
 */
const SEED_MEDIA: ReadonlyArray<{
  kind: Exclude<MediaGalleryKind, 'link'>;
  contentType: string;
  filename?: string;
}> = [
  { kind: 'image', contentType: 'image/webp' },
  { kind: 'document', contentType: 'application/pdf', filename: 'architecture.pdf' },
  { kind: 'image', contentType: 'image/jpeg' },
  { kind: 'video', contentType: 'video/mp4' },
  { kind: 'image', contentType: 'image/png' },
];

function seedMessages(conversationId: string, currentUserId: string): MessageDto[] {
  const turns = seedTurns(conversationId, currentUserId);
  if (conversationId !== 'seed-group-1') return turns;

  const now = Date.now();
  const media: MessageDto[] = SEED_MEDIA.map((item, index) => ({
    id: `seed-${conversationId}-media-${index + 1}`,
    conversationId,
    senderId: SEED_OTHER_USER_ID,
    senderDisplayName: SEED_OTHER_USER_NAME,
    kind: item.kind,
    body: '',
    clientMsgId: `seed-${conversationId}-media-${index + 1}`,
    seq: index + 1,
    createdAt: new Date(now - (60 - index) * 60_000).toISOString(),
    media: {
      key: `uploads/${SEED_OTHER_USER_ID}/seed-${index + 1}`,
      contentType: item.contentType,
      sizeBytes: 100_000,
      ...(item.filename === undefined ? {} : { filename: item.filename }),
    },
  }));
  return [...media, ...turns.map((turn) => ({ ...turn, seq: turn.seq + media.length }))];
}

function seedTurns(conversationId: string, currentUserId: string): MessageDto[] {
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
    // T13 put the sender's name on the message itself, off the same join T10
    // built. The mock has to agree with `listMembers` below, or the thread
    // labels a run one way and the members page another.
    senderDisplayName: turn.senderId === currentUserId ? SEED_CURRENT_USER_NAME : SEED_OTHER_USER_NAME,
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
/** FR-5.7 — what the server resolves for a reply: the pointer and a snapshot of the original, if it is in this list. */
function replyPointer(list: readonly MessageDto[], messageId: string): ReplyToDto {
  const original = list.find((candidate) => candidate.id === messageId);
  if (original === undefined) return { messageId, original: null };
  const retracted = original.retractedAt !== undefined;
  return {
    messageId,
    original: {
      seq: original.seq,
      senderId: original.senderId,
      senderDisplayName: original.senderDisplayName,
      kind: original.kind,
      preview: retracted || original.kind !== 'text' ? '' : original.body.slice(0, 140),
      retracted,
    },
  };
}

export function createMockChatService(currentUserId: string): ChatService {
  const conversations = seedConversations(currentUserId);
  const messagesByConversation = new Map<string, MessageDto[]>(
    conversations.map((conversation) => [conversation.id, seedMessages(conversation.id, currentUserId)]),
  );
  /** The caller's own read mark, per conversation — monotonic, like the real store. */
  const readMarks = new Map<string, number>();
  /** The caller's own delivery mark, per conversation — monotonic, lifted by a read (D-165). */
  const deliveredMarks = new Map<string, number>();
  /** Who is in each conversation now, and who was — `MemberPageDto`'s two lists, kept apart. */
  const rosters = new Map<string, Roster>();
  /** In-memory caches for E18 & FR-10.4 mock AI results so repeated requests simulate `cached: true`. */
  const translationCache = new Map<string, TranslateMessageResponse>();
  const summaryCache = new Map<string, SummarizeConversationResponse>();
  const askCache = new Map<string, AskAiResponse>();

  const nameOf = (userId: string): string | null =>
    userId === currentUserId ? SEED_CURRENT_USER_NAME : (MOCK_PEOPLE[userId] ?? null);
  const member = (userId: string, role: MemberDto['role'], joinedAtSeq: number): MemberDto => ({
    userId,
    role,
    joinedAtSeq,
    lastReadSeq: joinedAtSeq,
    lastDeliveredSeq: joinedAtSeq,
    displayName: nameOf(userId),
    avatarUrl: null,
  });
  const rosterOf = (conversationId: string): Roster => {
    let roster = rosters.get(conversationId);
    if (!roster) {
      roster = seedRoster(currentUserId);
      rosters.set(conversationId, roster);
    }
    return roster;
  };
  const lastSeq = (conversationId: string): number =>
    (messagesByConversation.get(conversationId) ?? []).reduce((max, m) => Math.max(max, m.seq), 0);
  const updateConversation = (
    conversationId: string,
    update: (c: ConversationDto) => ConversationDto,
  ): void => {
    const index = conversations.findIndex((c) => c.id === conversationId);
    if (index !== -1) conversations[index] = update(conversations[index]!);
  };

  /**
   * D-121 in the mock: every group change is a `kind: 'system'` message with
   * the next `seq`, and the list row's last line becomes it.
   */
  const appendSystem = (conversationId: string, system: SystemEventDto): void => {
    const list = messagesByConversation.get(conversationId) ?? [];
    const id = `mock-${nextMessageId++}`;
    const message: MessageDto = {
      id,
      conversationId,
      senderId: system.actorId,
      senderDisplayName: nameOf(system.actorId),
      kind: 'system',
      body: '',
      clientMsgId: id,
      seq: lastSeq(conversationId) + 1,
      createdAt: new Date().toISOString(),
      system,
    };
    list.push(message);
    messagesByConversation.set(conversationId, list);
    updateConversation(conversationId, (c) => ({
      ...c,
      lastMessageAt: message.createdAt,
      lastMessagePreview: '',
      lastMessageSenderId: system.actorId,
      lastMessageSenderDisplayName: nameOf(system.actorId),
      lastMessageSystem: system,
    }));
  };

  // F2 (D-176): one live invite per group, with its token — the mock keeps it in the clear, the server a hash.
  interface MockInvite {
    token: string;
    createdAt: string;
    expiresAt: string | null;
    maxUses: number | null;
    useCount: number;
  }
  const invites = new Map<string, MockInvite>();
  const mintInviteToken = (): string => {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  };
  const inviteView = (invite: MockInvite) => ({
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    maxUses: invite.maxUses,
    useCount: invite.useCount,
    usable:
      (invite.expiresAt === null || new Date(invite.expiresAt).getTime() > Date.now()) &&
      (invite.maxUses === null || invite.useCount < invite.maxUses),
  });

  /** The same refusals the server gives: not a group, not a member, not the owner. */
  const guardGroup = (conversationId: string, ownerOnly: boolean): ApiResult<Roster> => {
    const conversation = conversations.find((c) => c.id === conversationId);
    if (!conversation) return failure(ErrorCode.NotFound, 'conversation not found');
    if (conversation.kind !== 'group') return failure(ErrorCode.Invalid, 'not a group');
    const roster = rosterOf(conversationId);
    const me = roster.items.find((m) => m.userId === currentUserId);
    if (!me) return failure(ErrorCode.Forbidden, 'not a member');
    if (ownerOnly && me.role !== 'owner') return failure(ErrorCode.Forbidden, 'owner only');
    return { ok: true, value: roster };
  };

  // Chat extras (D-144): one pin per thread, and this user's own pin/mute per conversation.
  const pinnedByConversation = new Map<string, string>();
  const preferences = new Map<
    string,
    { pinnedAt?: string; mutedAt?: string; archivedAt?: string; markedUnreadAt?: string }
  >();
  const MAX_PINNED = 5;
  /** BUG-010 — conversations this user deleted from their own list. */
  const hiddenConversations = new Set<string>();

  /** The list as the server orders it: this user's pins first, newest pin first, then as stored. */
  const listWithPreferences = (): readonly ConversationDto[] => {
    const decorated = conversations
      .filter((c) => !hiddenConversations.has(c.id))
      .map((c) => {
        const { pinnedAt, mutedAt, archivedAt, markedUnreadAt } = preferences.get(c.id) ?? {};
        return {
          ...c,
          ...(pinnedAt === undefined ? {} : { pinnedAt }),
          ...(mutedAt === undefined ? {} : { mutedAt }),
          ...(archivedAt === undefined ? {} : { archivedAt }),
          ...(markedUnreadAt === undefined ? {} : { markedUnreadAt }),
        };
      });
    const pinned = decorated
      .filter((c) => c.pinnedAt !== undefined)
      .sort((a, b) => (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? ''));
    return [...pinned, ...decorated.filter((c) => c.pinnedAt === undefined)];
  };

  return {
    listConversations: async (): Promise<ApiResult<readonly ConversationDto[]>> => ({
      ok: true,
      value: listWithPreferences(),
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
        // Nothing has been said in a conversation that has only just been
        // opened, so the three `lastMessage*` fields are `null` together —
        // exactly what the real `toConversationDto` answers for one (T6).
        lastMessageAt: null,
        lastMessagePreview: null,
        lastMessageSenderId: null,
        lastMessageSenderDisplayName: null,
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
        senderDisplayName: SEED_CURRENT_USER_NAME,
        kind: request.kind,
        body: request.body,
        clientMsgId: request.clientMsgId,
        seq: list.length + 1,
        createdAt: new Date().toISOString(),
        ...(request.replyToMessageId === undefined
          ? {}
          : { replyTo: replyPointer(list, request.replyToMessageId) }),
        ...(request.mentions === undefined || request.mentions.length === 0
          ? {}
          : { mentions: request.mentions }),
        // FR-5.14: a voice message is its `media` block. Kept so the mock thread can draw (and play) it.
        ...(request.media === undefined ? {} : { media: request.media }),
        // FR-5.17: a poll is its `poll` block; the question is the body.
        ...(request.kind === 'poll' && request.poll !== undefined ? { poll: mockPoll(request.poll) } : {}),
      };
      list.push(message);
      messagesByConversation.set(conversationId, list);

      return { ok: true, value: message };
    },

    // FR-5.17. The same refusals as the server: unknown option, two ids on a single-choice poll, closed.
    votePoll: async (conversationId, messageId, optionIds): Promise<ApiResult<PollDto>> => {
      const message = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (message?.poll === undefined) return failure(ErrorCode.NotFound, 'poll not found');
      if (isPollClosed(message.poll, Date.now())) return failure(ErrorCode.Conflict, 'this poll is closed');
      const known = new Set(message.poll.options.map((option) => option.id));
      const distinct = [...new Set(optionIds)];
      if (distinct.some((id) => !known.has(id)) || (!message.poll.multiple && distinct.length > 1)) {
        return failure(ErrorCode.Invalid, 'invalid choice');
      }
      const poll = tallyPoll(
        message.poll,
        distinct.map((optionId) => ({ userId: currentUserId, optionId })),
        currentUserId,
      );
      applyToMessage(messagesByConversation, conversationId, messageId, (m) => ({ ...m, poll }));
      return { ok: true, value: poll };
    },

    closePoll: async (conversationId, messageId): Promise<ApiResult<PollDto>> => {
      const message = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (message?.poll === undefined) return failure(ErrorCode.NotFound, 'poll not found');
      if (message.senderId !== currentUserId)
        return failure(ErrorCode.Forbidden, 'only the creator may close');
      const poll: PollDto =
        message.poll.closedAt === undefined
          ? { ...message.poll, closedAt: new Date().toISOString() }
          : message.poll;
      applyToMessage(messagesByConversation, conversationId, messageId, (m) => ({ ...m, poll }));
      return { ok: true, value: poll };
    },

    // FR-5.16: a fixed card for example.com, nothing for any other page — deterministic, no network.
    getLinkPreview: async (url) => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return failure(ErrorCode.Invalid, 'invalid url');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return failure(ErrorCode.Invalid, 'invalid url');
      }
      if (parsed.hostname !== 'example.com') return { ok: true, value: { preview: null } };
      return {
        ok: true,
        value: {
          preview: {
            url: parsed.href,
            host: parsed.hostname,
            title: 'Example Domain',
            description: 'This domain is for use in illustrative examples in documents.',
            siteName: 'Example',
          },
        },
      };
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

    // FR-5.12. The same refusals as the server: the sender, a live text message, inside the window.
    editMessage: async (conversationId, messageId, request): Promise<ApiResult<MessageDto>> => {
      const message = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (!message) return failure(ErrorCode.NotFound, 'message not found');
      if (message.senderId !== currentUserId) return failure(ErrorCode.Forbidden, 'only the sender may edit');
      if (message.kind !== 'text' || message.retractedAt !== undefined) {
        return failure(ErrorCode.Invalid, 'this message cannot be edited');
      }
      if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS) {
        return failure(ErrorCode.Forbidden, 'this message can no longer be edited');
      }
      if (request.body.trim().length === 0) return failure(ErrorCode.Invalid, 'a message cannot be empty');
      const { mentions: dropped, ...rest } = message;
      void dropped; // replaced whole below
      const edited: MessageDto = {
        ...rest,
        body: request.body,
        editedAt: new Date().toISOString(),
        ...(request.mentions === undefined || request.mentions.length === 0
          ? {}
          : { mentions: request.mentions }),
      };
      applyToMessage(messagesByConversation, conversationId, messageId, () => edited);
      return { ok: true, value: edited };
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

    // --- chat extras (D-144) ---

    // The same refusals as the server: a message you could see, nothing
    // retracted or system, another conversation. The copy is flagged `forwarded`.
    forwardMessage: async (conversationId, messageId, targetConversationId, clientMsgId) => {
      if (conversationId === targetConversationId) {
        return failure(ErrorCode.Invalid, 'choose a different conversation to forward to');
      }
      const original = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (!original) return failure(ErrorCode.NotFound, 'message not found');
      if (original.retractedAt !== undefined || original.kind === 'system') {
        return failure(ErrorCode.Invalid, 'this message cannot be forwarded');
      }
      if (!conversations.some((c) => c.id === targetConversationId)) {
        return failure(ErrorCode.NotFound, 'conversation not found');
      }
      const list = messagesByConversation.get(targetConversationId) ?? [];
      const existing = list.find((m) => m.clientMsgId === clientMsgId);
      if (existing) return { ok: true, value: existing };

      const copy: MessageDto = {
        id: `mock-${nextMessageId++}`,
        conversationId: targetConversationId,
        senderId: currentUserId,
        senderDisplayName: SEED_CURRENT_USER_NAME,
        kind: original.kind,
        body: original.body,
        clientMsgId,
        seq: lastSeq(targetConversationId) + 1,
        createdAt: new Date().toISOString(),
        forwarded: true,
        ...(original.media === undefined ? {} : { media: original.media }),
      };
      list.push(copy);
      messagesByConversation.set(targetConversationId, list);
      updateConversation(targetConversationId, (c) => ({
        ...c,
        lastMessageAt: copy.createdAt,
        lastMessagePreview: copy.body,
        lastMessageSenderId: currentUserId,
        lastMessageSenderDisplayName: SEED_CURRENT_USER_NAME,
      }));
      return { ok: true, value: copy };
    },

    getPinnedMessage: async (conversationId) => {
      const pinnedId = pinnedByConversation.get(conversationId);
      const message = pinnedId
        ? messagesByConversation.get(conversationId)?.find((m) => m.id === pinnedId)
        : undefined;
      return {
        ok: true,
        value: { message: message && message.retractedAt === undefined ? message : null },
      };
    },

    pinMessage: async (conversationId, messageId) => {
      const message = messagesByConversation.get(conversationId)?.find((m) => m.id === messageId);
      if (!message) return failure(ErrorCode.NotFound, 'message not found');
      if (message.retractedAt !== undefined || message.kind === 'system') {
        return failure(ErrorCode.Invalid, 'this message cannot be pinned');
      }
      if (pinnedByConversation.get(conversationId) === messageId) return { ok: true, value: undefined };
      pinnedByConversation.set(conversationId, messageId);
      appendSystem(conversationId, { type: 'message_pinned', actorId: currentUserId, messageId });
      return { ok: true, value: undefined };
    },

    unpinMessage: async (conversationId) => {
      if (!pinnedByConversation.delete(conversationId)) return { ok: true, value: undefined };
      appendSystem(conversationId, { type: 'message_unpinned', actorId: currentUserId });
      return { ok: true, value: undefined };
    },

    setConversationPreferences: async (conversationId, change) => {
      if (
        change.pinned === undefined &&
        change.muted === undefined &&
        change.archived === undefined &&
        change.markedUnread === undefined
      ) {
        return failure(ErrorCode.Invalid, 'say what to change: pinned, muted, archived or markedUnread');
      }
      if (!conversations.some((c) => c.id === conversationId)) {
        return failure(ErrorCode.NotFound, 'conversation not found');
      }
      const current = { ...(preferences.get(conversationId) ?? {}) };
      const now = new Date().toISOString();
      if (change.pinned === true && current.pinnedAt === undefined) {
        const others = [...preferences.entries()].filter(
          ([id, p]) => id !== conversationId && p.pinnedAt !== undefined,
        ).length;
        if (others >= MAX_PINNED) {
          return failure(ErrorCode.Conflict, `you can pin at most ${MAX_PINNED} conversations`);
        }
        current.pinnedAt = now;
      }
      if (change.pinned === false) delete current.pinnedAt;
      if (change.muted === true && current.mutedAt === undefined) current.mutedAt = now;
      if (change.muted === false) delete current.mutedAt;
      // FR-2.11, as the server does: archiving drops the pin, pinning unarchives.
      if (change.archived === true && current.archivedAt === undefined) {
        current.archivedAt = now;
        delete current.pinnedAt;
      }
      if (change.archived === false || change.pinned === true) delete current.archivedAt;
      if (change.markedUnread === true && current.markedUnreadAt === undefined) current.markedUnreadAt = now;
      if (change.markedUnread === false) delete current.markedUnreadAt;
      preferences.set(conversationId, current);
      return { ok: true, value: undefined };
    },

    deleteConversation: async (conversationId) => {
      if (!conversations.some((c) => c.id === conversationId)) {
        return failure(ErrorCode.NotFound, 'conversation not found');
      }
      hiddenConversations.add(conversationId);
      preferences.delete(conversationId);
      return { ok: true, value: undefined };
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
      // An `.audio` suffix on a voice upload's key is how `getMediaViewUrl` below knows to hand back a playable clip.
      const suffix = request.contentType.startsWith('audio/') ? MOCK_AUDIO_SUFFIX : '';
      const key = `${mediaKeyPrefix(currentUserId)}${crypto.randomUUID()}${suffix}`;
      return {
        ok: true,
        value: { url: `mock://upload/${key}`, fields: { key, 'Content-Type': request.contentType }, key },
      };
    },

    getMediaViewUrl: async (_conversationId, key): Promise<ApiResult<MediaViewUrlResponse>> => ({
      ok: true,
      value: {
        // A voice message plays a second of silence; everything else keeps its unplayable `mock://` URL.
        url: key.endsWith(MOCK_AUDIO_SUFFIX) ? silentWavDataUrl() : `mock://view/${key}`,
        expiresAt: new Date(Date.now() + MEDIA_URL_TTL_SECONDS.view * 1000).toISOString(),
      },
    }),

    // --- release #7: read state (FR-3.7, FR-9.2) ---

    // Monotonic, the same guarantee the real store gives with `greatest()` —
    // a mock that let the mark go backwards would make a debounce bug in the
    // caller look correct here and fail only against the deployed stack.
    markRead: async (conversationId, seq) => {
      readMarks.set(conversationId, Math.max(readMarks.get(conversationId) ?? 0, seq));
      // D-165: read implies delivered, as the real store does in one statement.
      deliveredMarks.set(conversationId, Math.max(deliveredMarks.get(conversationId) ?? 0, seq));
      return { ok: true, value: undefined };
    },

    markDelivered: async (conversationId, seq) => {
      deliveredMarks.set(conversationId, Math.max(deliveredMarks.get(conversationId) ?? 0, seq));
      return { ok: true, value: undefined };
    },

    listMembers: async (conversationId) => {
      const roster = rosterOf(conversationId);
      return {
        ok: true,
        value: {
          items: roster.items.map((m) =>
            m.userId === currentUserId
              ? {
                  ...m,
                  lastReadSeq: readMarks.get(conversationId) ?? m.lastReadSeq,
                  lastDeliveredSeq: deliveredMarks.get(conversationId) ?? m.lastDeliveredSeq,
                }
              : m,
          ),
          // Somebody who left: their messages are still in the thread and still
          // need a name (T10). Never counted — "N members" and "seen by N" come
          // from `items` alone.
          formerMembers: [...roster.former],
        },
      };
    },

    // --- release #7: presence (FR-3.4, D-10) ---

    // The seeded other user is always online so the dot has something to show;
    // anyone else is offline. A mock that returned `true` for everyone would
    // hide a wrong id being passed in.
    getPresence: async (userId) => ({
      ok: true,
      value: { userId, online: userId === SEED_OTHER_USER_ID },
    }),

    // FR-3.10, D-181 — the seeded other user is the only online friend, for the same reason as above.
    getFriendsOnline: async () => ({ ok: true, value: { online: [SEED_OTHER_USER_ID] } }),

    // --- release #11: groups (D-121) ---

    createGroup: async (name, memberIds) => {
      const id = `mock-group-${nextMessageId++}`;
      const others = [...new Set(memberIds)].filter((userId) => userId !== currentUserId);
      const conversation: ConversationDto = {
        id,
        kind: 'group',
        name: name.trim(),
        avatarUrl: null,
        ownerId: currentUserId,
        createdAt: new Date().toISOString(),
        lastMessageAt: null,
        lastMessagePreview: null,
        lastMessageSenderId: null,
        lastMessageSenderDisplayName: null,
        unreadCount: 0,
        peerUserId: null,
        peerDisplayName: null,
      };
      conversations.unshift(conversation);
      messagesByConversation.set(id, []);
      rosters.set(id, {
        items: [member(currentUserId, 'owner', 0), ...others.map((userId) => member(userId, 'member', 0))],
        former: [],
      });
      appendSystem(id, { type: 'group_created', actorId: currentUserId, name: conversation.name ?? '' });
      if (others.length > 0)
        appendSystem(id, { type: 'members_added', actorId: currentUserId, userIds: others });
      return { ok: true, value: conversations[0]! };
    },

    addMember: async (conversationId, userId) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const roster = guarded.value;
      // Already a member: a no-op, as on the server.
      if (roster.items.some((m) => m.userId === userId)) return { ok: true, value: undefined };
      // A re-added former member is a member again, and in `items` only.
      roster.former = roster.former.filter((m) => m.userId !== userId);
      // Their history starts here (FR-2.3): nothing at or below this seq.
      roster.items.push(member(userId, 'member', lastSeq(conversationId)));
      appendSystem(conversationId, { type: 'members_added', actorId: currentUserId, userIds: [userId] });
      return { ok: true, value: undefined };
    },

    removeMember: async (conversationId, userId) => {
      if (userId === currentUserId) return failure(ErrorCode.Invalid, 'use leaveConversation to leave');
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const roster = guarded.value;
      const target = roster.items.find((m) => m.userId === userId);
      if (!target) return failure(ErrorCode.NotFound, 'not a member');
      roster.items = roster.items.filter((m) => m.userId !== userId);
      roster.former = [...roster.former.filter((m) => m.userId !== userId), target];
      appendSystem(conversationId, { type: 'member_removed', actorId: currentUserId, userId });
      return { ok: true, value: undefined };
    },

    leaveConversation: async (conversationId) => {
      const guarded = guardGroup(conversationId, false);
      if (!guarded.ok) return guarded;
      const roster = guarded.value;
      const me = roster.items.find((m) => m.userId === currentUserId)!;
      // FR-2.5: an owner hands the group over first, unless nobody else is left.
      if (me.role === 'owner' && roster.items.length > 1) {
        return failure(ErrorCode.Conflict, 'transfer ownership before leaving');
      }
      appendSystem(conversationId, { type: 'member_left', actorId: currentUserId });
      roster.items = roster.items.filter((m) => m.userId !== currentUserId);
      roster.former = [...roster.former, me];
      // Gone from the caller's list, as `GET /conversations` lists memberships.
      const index = conversations.findIndex((c) => c.id === conversationId);
      if (index !== -1) conversations.splice(index, 1);
      return { ok: true, value: undefined };
    },

    renameGroup: async (conversationId, name) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const trimmed = name.trim();
      if (trimmed.length === 0) return failure(ErrorCode.Invalid, 'name must not be empty');
      updateConversation(conversationId, (c) => ({ ...c, name: trimmed }));
      appendSystem(conversationId, { type: 'renamed', actorId: currentUserId, name: trimmed });
      return { ok: true, value: undefined };
    },

    transferOwner: async (conversationId, userId) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const roster = guarded.value;
      if (!roster.items.some((m) => m.userId === userId)) return failure(ErrorCode.NotFound, 'not a member');
      if (userId === currentUserId) return { ok: true, value: undefined };
      roster.items = roster.items.map((m): MemberDto => {
        if (m.userId === userId) return { ...m, role: 'owner' };
        if (m.userId === currentUserId) return { ...m, role: 'member' };
        return m;
      });
      updateConversation(conversationId, (c) => ({ ...c, ownerId: userId }));
      appendSystem(conversationId, { type: 'owner_transferred', actorId: currentUserId, userId });
      return { ok: true, value: undefined };
    },

    getGroupAvatarUploadUrl: async (conversationId, request) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const key = `avatars/conversations/${conversationId}/${crypto.randomUUID()}.webp`;
      return {
        ok: true,
        value: { url: `mock://upload/${key}`, fields: { key, 'Content-Type': request.contentType }, key },
      };
    },

    setGroupAvatar: async (conversationId, avatarKey) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      // D-53's prefix rule, as the server applies it: only this group's own key.
      if (!avatarKey.startsWith(`avatars/conversations/${conversationId}/`)) {
        return failure(ErrorCode.Forbidden, 'not this group’s avatar key');
      }
      updateConversation(conversationId, (c) => ({ ...c, avatarUrl: MOCK_AVATAR_URL }));
      appendSystem(conversationId, { type: 'avatar_changed', actorId: currentUserId });
      return { ok: true, value: undefined };
    },

    // --- F2 (FR-2.12, D-176): a group's invite link, with the server's refusals ---

    getGroupInvite: async (conversationId) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const invite = invites.get(conversationId);
      return { ok: true, value: { invite: invite === undefined ? null : inviteView(invite) } };
    },

    createGroupInvite: async (conversationId, request = {}) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      const days = request.expiresInDays === undefined ? 7 : request.expiresInDays;
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) {
        return failure(ErrorCode.Invalid, 'an invite lasts 1 to 365 days, or never');
      }
      const maxUses = request.maxUses ?? null;
      if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10_000)) {
        return failure(ErrorCode.Invalid, 'an invite allows 1 to 10000 joins, or any number');
      }
      // Regenerating replaces the old link: it stops resolving, as on the server.
      const created: MockInvite = {
        token: mintInviteToken(),
        createdAt: new Date().toISOString(),
        expiresAt: days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString(),
        maxUses,
        useCount: 0,
      };
      invites.set(conversationId, created);
      return { ok: true, value: { ...inviteView(created), token: created.token } };
    },

    revokeGroupInvite: async (conversationId) => {
      const guarded = guardGroup(conversationId, true);
      if (!guarded.ok) return guarded;
      invites.delete(conversationId);
      return { ok: true, value: undefined };
    },

    joinGroupByInvite: async (token) => {
      const found = [...invites.entries()].find(([, invite]) => invite.token === token);
      // One answer for every unusable link, as on the server.
      const unusable = failure(ErrorCode.NotFound, 'invite not found');
      if (found === undefined) return unusable;
      const [conversationId, invite] = found;
      if (!inviteView(invite).usable) return unusable;
      const roster = rosterOf(conversationId);
      if (roster.items.some((m) => m.userId === currentUserId)) {
        return { ok: true, value: { conversationId, joined: false } };
      }
      invite.useCount += 1;
      roster.former = roster.former.filter((m) => m.userId !== currentUserId);
      roster.items.push(member(currentUserId, 'member', lastSeq(conversationId)));
      appendSystem(conversationId, { type: 'member_joined', actorId: currentUserId });
      return { ok: true, value: { conversationId, joined: true } };
    },

    // --- release #11: looking back (D-123) ---

    getMediaGallery: async (conversationId, kind, beforeSeq, limit) => {
      const eligible = (messagesByConversation.get(conversationId) ?? []).filter(
        (m) =>
          m.retractedAt === undefined &&
          (kind === 'link' ? m.kind === 'text' && /https?:\/\//i.test(m.body) : m.kind === kind),
      );
      return { ok: true, value: pageBackwards(eligible, beforeSeq, limit) };
    },

    searchMessages: async (conversationId, query, beforeSeq, limit) => {
      const needle = fold(query.trim());
      if (needle.length === 0) return { ok: true, value: { items: [], nextBeforeSeq: null } };
      const eligible = (messagesByConversation.get(conversationId) ?? []).filter(
        (m) => m.kind === 'text' && m.retractedAt === undefined && fold(m.body).includes(needle),
      );
      return { ok: true, value: pageBackwards(eligible, beforeSeq, limit) };
    },

    listConversationsInCommonWith: async (userId) => ({
      ok: true,
      value: conversations.filter((c) => {
        if (c.kind !== 'group') return false;
        const items = rosterOf(c.id).items;
        return items.some((m) => m.userId === userId) && items.some((m) => m.userId === currentUserId);
      }),
    }),

    translateMessage: async (
      request: TranslateMessageRequest,
    ): Promise<ApiResult<TranslateMessageResponse>> => {
      const memberRow = rosterOf(request.conversationId).items.find((m) => m.userId === currentUserId);
      if (!memberRow) {
        return failure(ErrorCode.Forbidden, 'not a member');
      }

      const found = (messagesByConversation.get(request.conversationId) ?? []).find(
        (m) => m.id === request.messageId,
      );
      if (!found) return failure(ErrorCode.NotFound, 'message not found');

      if (found.seq <= memberRow.joinedAtSeq) {
        return failure(ErrorCode.Forbidden, 'cannot translate messages sent before you joined');
      }

      if (found.retractedAt !== undefined) {
        return failure(ErrorCode.Conflict, 'retracted messages cannot be translated');
      }

      if (found.kind !== 'text' || found.body.trim().length === 0) {
        return failure(ErrorCode.Invalid, 'message cannot be translated');
      }

      const trimmed = found.body.trim();
      if (isMockSameLanguage(trimmed, request.targetLang)) {
        return {
          ok: true,
          value: {
            messageId: found.id,
            targetLang: request.targetLang,
            text: trimmed,
            cached: false,
            skipped: true,
          },
        };
      }

      const cacheKey = `${found.id}:${request.targetLang}`;
      const hit = translationCache.get(cacheKey);
      if (hit) {
        return { ok: true, value: { ...hit, cached: true } };
      }

      const translated = mockTranslateBody(trimmed, request.targetLang);
      const result: TranslateMessageResponse = {
        messageId: found.id,
        targetLang: request.targetLang,
        text: translated,
        cached: false,
      };
      translationCache.set(cacheKey, result);
      return { ok: true, value: result };
    },

    summarizeConversation: async (
      request: SummarizeConversationRequest,
    ): Promise<ApiResult<SummarizeConversationResponse>> => {
      if (
        !Number.isInteger(request.fromSeq) ||
        !Number.isInteger(request.toSeq) ||
        request.fromSeq < 1 ||
        request.toSeq < request.fromSeq
      ) {
        return failure(ErrorCode.Invalid, 'invalid sequence range');
      }

      if (
        !conversations.some((c) => c.id === request.conversationId) &&
        !messagesByConversation.has(request.conversationId)
      ) {
        return failure(ErrorCode.NotFound, 'conversation not found');
      }

      const memberRow = rosterOf(request.conversationId).items.find((m) => m.userId === currentUserId);
      if (!memberRow) return failure(ErrorCode.Forbidden, 'not a member');
      if (request.fromSeq <= memberRow.joinedAtSeq) {
        return failure(ErrorCode.Forbidden, 'cannot summarize messages sent before you joined');
      }

      const all = messagesByConversation.get(request.conversationId) ?? [];
      const eligible = all
        .filter(
          (m) =>
            m.kind === 'text' &&
            m.retractedAt === undefined &&
            m.body.trim().length > 0 &&
            m.seq >= request.fromSeq &&
            m.seq <= request.toSeq &&
            m.seq > memberRow.joinedAtSeq,
        )
        .sort((a, b) => a.seq - b.seq);

      if (eligible.length === 0) {
        return failure(ErrorCode.Invalid, 'no text messages in range');
      }
      if (eligible.length > 200) {
        return failure(ErrorCode.Invalid, 'cannot summarize more than 200 messages at once');
      }

      const targetLang = request.targetLang ?? 'vi';
      const cacheKey = `${request.conversationId}:${request.fromSeq}:${request.toSeq}:${targetLang}`;
      const hit = summaryCache.get(cacheKey);
      if (hit) {
        return { ok: true, value: { ...hit, cached: true } };
      }

      const speakerMap = new Map<string, string>();
      let totalChars = 0;
      let includedCount = 0;
      let truncated = false;
      let lastIncluded: MessageDto | undefined;

      for (const m of eligible) {
        const speaker = speakerMap.get(m.senderId) ?? `Speaker ${speakerMap.size + 1}`;
        const collapsed = m.body.replace(/\s+/g, ' ').trim();
        const clipped = collapsed.length > 1_500 ? `${collapsed.slice(0, 1_499)}…` : collapsed;
        const lineLen = `${speaker}: ${clipped}`.length;
        if (includedCount > 0 && totalChars + lineLen + 1 > 12_000) {
          truncated = true;
          break;
        }
        speakerMap.set(m.senderId, speaker);
        totalChars += lineLen + 1;
        includedCount += 1;
        lastIncluded = m;
      }

      const speakers = [...speakerMap.values()];
      const preview = lastIncluded?.body.trim() ?? '';
      const summary =
        targetLang === 'vi'
          ? `- Thành viên tham gia: ${speakers.join(', ')}\n- Tổng số tin nhắn văn bản: ${includedCount}\n- Điểm gần nhất: ${preview}`
          : `- Participants: ${speakers.join(', ')}\n- Text messages summarized: ${includedCount}\n- Latest point: ${preview}`;

      const result: SummarizeConversationResponse = {
        conversationId: request.conversationId,
        fromSeq: request.fromSeq,
        toSeq: request.toSeq,
        messageCount: includedCount,
        targetLang,
        summary,
        cached: false,
        ...(truncated ? { truncated: true } : {}),
      };
      summaryCache.set(cacheKey, result);
      return { ok: true, value: result };
    },

    askAi: async (request: AskAiRequest): Promise<ApiResult<AskAiResponse>> => {
      if (
        !conversations.some((c) => c.id === request.conversationId) &&
        !messagesByConversation.has(request.conversationId)
      ) {
        return failure(ErrorCode.NotFound, 'conversation not found');
      }

      const memberRow = rosterOf(request.conversationId).items.find((m) => m.userId === currentUserId);
      if (!memberRow) return failure(ErrorCode.Forbidden, 'not a member');

      const all = messagesByConversation.get(request.conversationId) ?? [];
      const found = all.find((m) => m.id === request.messageId);
      if (!found) return failure(ErrorCode.NotFound, 'message not found');
      if (found.seq <= memberRow.joinedAtSeq) {
        return failure(ErrorCode.Forbidden, 'cannot ask AI about messages sent before you joined');
      }
      if (found.retractedAt !== undefined) {
        return failure(ErrorCode.Conflict, 'retracted messages cannot be used to ask AI');
      }
      if (found.kind !== 'text') {
        return failure(ErrorCode.Invalid, 'only text messages can invoke @ottAI');
      }

      const question = extractMockAiQuestion(found.body);
      if (question === null) {
        return failure(ErrorCode.Invalid, 'question after @ottAI is empty');
      }

      const targetLang = request.targetLang ?? 'vi';
      const cacheKey = `${found.id}:${targetLang}`;
      const hit = askCache.get(cacheKey);
      if (hit) {
        return { ok: true, value: { ...hit, cached: true } };
      }

      const context = all
        .filter(
          (m) =>
            m.kind === 'text' &&
            m.retractedAt === undefined &&
            m.body.trim().length > 0 &&
            m.seq > memberRow.joinedAtSeq &&
            m.seq < found.seq,
        )
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 20);

      const answer =
        targetLang === 'vi'
          ? `[ottAI] Phản hồi cho "${question}" (dựa trên ${context.length} tin nhắn ngữ cảnh).`
          : `[ottAI] Answer for "${question}" (using ${context.length} context messages).`;

      const result: AskAiResponse = {
        messageId: found.id,
        conversationId: request.conversationId,
        targetLang,
        answer,
        contextCount: context.length,
        cached: false,
      };
      askCache.set(cacheKey, result);
      return { ok: true, value: result };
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

interface Roster {
  items: MemberDto[];
  former: MemberDto[];
}

/** What every conversation the mock did not create answers: the caller owns it, one other is in it, one left. */
function seedRoster(currentUserId: string): Roster {
  return {
    items: [
      {
        userId: currentUserId,
        role: 'owner',
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        displayName: SEED_CURRENT_USER_NAME,
        avatarUrl: null,
      },
      {
        userId: SEED_OTHER_USER_ID,
        role: 'member',
        joinedAtSeq: 0,
        lastReadSeq: 1,
        lastDeliveredSeq: 1,
        displayName: SEED_OTHER_USER_NAME,
        avatarUrl: null,
      },
    ],
    former: [
      {
        userId: 'seed-departed',
        role: 'member',
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        displayName: MOCK_PEOPLE['seed-departed'] ?? null,
        avatarUrl: null,
      },
    ],
  };
}

/** A fresh poll as the server stores it: ids `o1…`, nobody has voted. `POLL_LIMITS` bounds the options. */
function mockPoll(request: CreatePollRequest): PollDto {
  const anonymous = request.anonymous === true;
  return {
    multiple: request.multiple === true,
    anonymous,
    ...(request.closesAt === undefined ? {} : { closesAt: request.closesAt }),
    options: request.options.slice(0, POLL_LIMITS.maxOptions).map((text, index) => ({
      id: `o${index + 1}`,
      text,
      count: 0,
      mine: false,
      ...(anonymous ? {} : { voterIds: [] }),
    })),
    voterCount: 0,
  };
}

function failure(code: ErrorCode, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

/** One pixel: what a "set" avatar resolves to when there is no bucket behind the mock, so an <img> loads. */
export const MOCK_AVATAR_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * The server's paging for both browse routes (D-123): newest first, `seq`
 * strictly below the cursor, and a next cursor only while more remain.
 */
function pageBackwards(
  eligible: readonly MessageDto[],
  beforeSeq: number | null,
  limit: number,
): { items: MessageDto[]; nextBeforeSeq: number | null } {
  const below = eligible.filter((m) => beforeSeq === null || m.seq < beforeSeq).sort((a, b) => b.seq - a.seq);
  const items = below.slice(0, limit);
  return { items, nextBeforeSeq: below.length > limit ? (items.at(-1)?.seq ?? null) : null };
}

/** Accent-insensitive, as the server's search is: "tran" finds "Trần", "dung" finds "Đúng". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

const MOCK_VI_DIACRITICS = /[ăâđêôơưàáạảãầấậẩẫằắặẳẵèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;

function isMockSameLanguage(text: string, targetLang: 'vi' | 'en'): boolean {
  const hasVi = MOCK_VI_DIACRITICS.test(text);
  if (targetLang === 'vi') return hasVi;
  return !hasVi && /^[a-zA-Z0-9\s.,!?'"’—–\-:;()/]+$/.test(text);
}

function mockTranslateBody(text: string, targetLang: 'vi' | 'en'): string {
  return targetLang === 'vi' ? `[Bản dịch VI] ${text}` : `[EN translation] ${text}`;
}

function extractMockAiQuestion(body: string): string | null {
  if (!/(?:^|[^\p{L}\p{N}_.])@ottai(?![\p{L}\p{N}_])/iu.test(body)) return null;
  const stripped = body
    .replace(/(^|[^\p{L}\p{N}_.])@ottai(?![\p{L}\p{N}_])/giu, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[\s,:;-]+/, '')
    .trim();
  return stripped.length > 0 ? stripped : null;
}
