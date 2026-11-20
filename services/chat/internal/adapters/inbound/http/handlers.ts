import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { addMember } from '@chat/application/add-member.js';
import { createGroup } from '@chat/application/create-group.js';
import { leaveGroup } from '@chat/application/leave-group.js';
import { listCommonGroups } from '@chat/application/list-common-groups.js';
import { listConversations } from '@chat/application/list-conversations.js';
import { listMembers } from '@chat/application/list-members.js';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import { loadPollViews } from '@chat/application/poll-view.js';
import { readHistory } from '@chat/application/read-history.js';
import { removeMember } from '@chat/application/remove-member.js';
import { renameGroup } from '@chat/application/rename-group.js';
import { changeGroupAvatar } from '@chat/application/change-group-avatar.js';
import { sendMessage } from '@chat/application/send-message.js';
import { transferOwnership } from '@chat/application/transfer-ownership.js';
import {
  authenticate,
  errorResponse,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import { groupAvatarUrlFromBody } from './handlers/avatar.js';
import type { GroupChangePorts } from '@chat/application/commit-group-change.js';
import type { ChatDeps } from './types.js';
import { parseConversationsQuery } from './translate/conversations-query.js';
import { toConversationDto, toMemberPageDto, toMessageDto, toMessagePageDto } from './translate/dto.js';
import {
  parseAddMemberBody,
  parseCreateConversationBody,
  parseHistoryQuery,
  parseUpdateGroupBody,
  parseSendMessageBody,
  parseTransferOwnershipBody,
} from './translate/request.js';

/**
 * Every route starts the same way: verify the caller, or answer 401. DRY-ing
 * this out is what keeps each handler below to "translate, call, respond".
 *
 * Exported (release #7, T5) so `handlers/presence.ts` — a separate file, the
 * same way `handlers/reactions.ts` and `handlers/read-state.ts` already are —
 * can reuse it rather than duplicating auth parsing. No behaviour change.
 */
export async function withCaller(
  deps: ChatDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

export function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
  return result.ok ? onOk(result.value) : errorResponse(result.error);
}

export function requireParam(request: HttpRequest, name: string): Result<string, AppError> {
  const value = request.params[name];
  return value === undefined || value.length === 0
    ? err(appError(ErrorCode.Invalid, `missing ${name}`))
    : ok(value);
}

/**
 * What every group admin use case takes (D-121): the transaction the change
 * and its system message share, and the bus the message is published on.
 */
function groupChange(deps: ChatDeps): GroupChangePorts {
  return {
    transaction: deps.transaction,
    events: deps.events,
    outboxRelay: deps.outboxRelay,
    clock: deps.clock,
  };
}

/** `POST /conversations` — opens a direct conversation, or creates a group (FR-2.1). */
export async function postConversations(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseCreateConversationBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    if (parsed.value.kind === 'direct') {
      const result = await openDirectConversation(
        {
          conversations: deps.conversations,
          memberships: deps.memberships,
          blocks: deps.blocks,
          friends: deps.friends,
          outboxRelay: deps.outboxRelay,
          preferences: deps.preferences,
          clock: deps.clock,
        },
        { callerId: caller.userId, otherUserId: parsed.value.userId },
      );
      // A conversation that has just been opened has no messages and nothing
      // unread, but it *does* have a peer — and the client that opened it is
      // about to title a thread with them. The name is not read here: the
      // caller already knows who they asked for, and the list read that
      // follows resolves it (main, `733d752`).
      const peerUserId = parsed.value.userId;
      return respondFrom(result, (conversation) =>
        okResponse(
          toConversationDto({
            conversation,
            lastMessage: null,
            unreadCount: 0,
            directPeer: { userId: peerUserId, displayName: null, avatarUrl: null },
          }),
          201,
        ),
      );
    }

    const result = await createGroup(
      { ...groupChange(deps), limiter: deps.limiter },
      {
        ownerId: caller.userId,
        name: parsed.value.name,
        memberIds: parsed.value.memberIds,
      },
    );
    return respondFrom(result, (conversation) => okResponse(toConversationDto(conversation), 201));
  });
}

const commonGroupsNotConfigured = appError(
  ErrorCode.Internal,
  'commonWith is not configured in this environment',
);

/** `GET /conversations` — every conversation the caller currently belongs to (FR-2.2, FR-4.1). */
export async function getConversations(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    // release #11 B3 — `?commonWith=<userId>`: the groups both are in.
    const query = parseConversationsQuery(request.query);
    if (!query.ok) return errorResponse(query.error);
    if (query.value.commonWith !== undefined) {
      if (deps.commonGroups === undefined) return errorResponse(commonGroupsNotConfigured);
      const common = await listCommonGroups(
        { conversations: deps.conversations, commonGroups: deps.commonGroups },
        { userId: caller.userId, otherUserId: query.value.commonWith },
      );
      return respondFrom(common, (entries) => okResponse(entries.map(toConversationDto)));
    }

    const result = await listConversations({ conversations: deps.conversations }, { userId: caller.userId });
    return respondFrom(result, (entries) => okResponse(entries.map(toConversationDto)));
  });
}

/** `GET /conversations/:id/messages` — cursor-paginated history (FR-3.2). */
export async function getMessages(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const parsed = parseHistoryQuery(request.query);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await readHistory(
      {
        messages: deps.messages,
        memberships: deps.memberships,
        ...(deps.reactions === undefined ? {} : { reactions: deps.reactions }),
        ...(deps.polls === undefined ? {} : { polls: deps.polls }),
      },
      {
        conversationId: conversationId.value,
        callerId: caller.userId,
        beforeSeq: parsed.value.before ?? null,
        limit: parsed.value.limit,
      },
    );
    return respondFrom(result, (history) =>
      okResponse(toMessagePageDto(history.messages, parsed.value.limit, history.reactions, history.polls)),
    );
  });
}

/** `POST /conversations/:id/messages` — `clientMsgId` makes a retry idempotent (FR-3.8). */
export async function postMessages(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const parsed = parseSendMessageBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await sendMessage(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        messages: deps.messages,
        media: deps.media,
        events: deps.events,
        policy: deps.policy,
        bannedTerms: deps.bannedTerms,
        blocks: deps.blocks,
        friends: deps.friends,
        limiter: deps.limiter,
        clock: deps.clock,
      },
      {
        conversationId: conversationId.value,
        senderId: caller.userId,
        kind: parsed.value.kind,
        body: parsed.value.body,
        clientMsgId: parsed.value.clientMsgId,
        // Spread rather than assigned directly: zod's `.optional()` types a
        // missing `media` as `media?: T | undefined` (key optional, value
        // widened), while `SendMessageInput.media` is `media?: MediaDto` (key
        // optional only) — with `exactOptionalPropertyTypes` those are not
        // the same type, and a direct assignment does not compile.
        ...(parsed.value.media === undefined ? {} : { media: parsed.value.media }),
        ...(parsed.value.replyToMessageId === undefined
          ? {}
          : { replyToMessageId: parsed.value.replyToMessageId }),
        ...(parsed.value.mentions === undefined ? {} : { mentions: parsed.value.mentions }),
        ...(parsed.value.poll === undefined ? {} : { poll: parsed.value.poll }),
      },
    );
    if (!result.ok) return errorResponse(result.error);
    // A retried poll send answers the poll as it stands now, not as it was first sent (FR-5.17).
    const polls = await loadPollViews(deps, [result.value], caller.userId);
    return okResponse(
      toMessageDto(result.value, undefined, polls.ok ? polls.value.get(result.value.id) : undefined),
      201,
    );
  });
}

/** `PATCH /conversations/:id` — rename a group and/or change its avatar, owner only (FR-2.6). */
export async function patchConversation(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const parsed = parseUpdateGroupBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);
    const { name } = parsed.value;
    const target = { conversationId: conversationId.value, callerId: caller.userId };
    // D-122: an uploaded key is checked (owner, prefix, HeadObject) and turned
    // into its public URL before anything is written.
    const resolved = await groupAvatarUrlFromBody(deps, target, parsed.value);
    if (!resolved.ok) return errorResponse(resolved.error);
    const avatarUrl = resolved.value;

    if (name !== undefined) {
      const renamed = await renameGroup(groupChange(deps), { ...target, name });
      if (!renamed.ok) return errorResponse(renamed.error);
    }
    if (avatarUrl !== undefined) {
      const changed = await changeGroupAvatar(groupChange(deps), { ...target, avatarUrl });
      if (!changed.ok) return errorResponse(changed.error);
    }
    return noContentResponse();
  });
}

/** `POST /conversations/:id/members` — owner only (FR-2.3). */
/**
 * `GET /conversations/:id/members` — who is here, and how far each has read
 * (FR-3.7, FR-9.2). The read side of `PUT /conversations/:id/read`.
 *
 * This is also how a client gets its **own** mark back after a reconnect,
 * rather than assuming the gap was empty (FR-3.6).
 */
export async function getMembers(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await listMembers(
      { memberships: deps.memberships },
      { conversationId: conversationId.value, callerId: caller.userId },
    );
    return respondFrom(result, (members) => okResponse(toMemberPageDto(members)));
  });
}

export async function postMembers(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const parsed = parseAddMemberBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await addMember(groupChange(deps), {
      conversationId: conversationId.value,
      callerId: caller.userId,
      targetUserId: parsed.value.userId,
    });
    return respondFrom(result, () => okResponse({ userId: parsed.value.userId }, 201));
  });
}

/**
 * `DELETE /conversations/:id/members/:userId` — a caller removing themselves
 * is leaving (FR-2.5, an owner must transfer first); removing anyone else is
 * owner-only (FR-2.4). Both land on this one route; which use case answers is
 * decided here, not duplicated in either use case.
 */
export async function deleteMember(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const targetUserId = requireParam(request, 'userId');
    if (!targetUserId.ok) return errorResponse(targetUserId.error);

    const result =
      targetUserId.value === caller.userId
        ? await leaveGroup(groupChange(deps), { conversationId: conversationId.value, userId: caller.userId })
        : await removeMember(groupChange(deps), {
            conversationId: conversationId.value,
            callerId: caller.userId,
            targetUserId: targetUserId.value,
          });

    return respondFrom(result, noContentResponse);
  });
}

/** `POST /conversations/:id/owner` — current owner only (FR-2.5, FR-2.7). */
export async function postOwner(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const parsed = parseTransferOwnershipBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await transferOwnership(groupChange(deps), {
      conversationId: conversationId.value,
      callerId: caller.userId,
      newOwnerId: parsed.value.userId,
    });
    return respondFrom(result, noContentResponse);
  });
}
