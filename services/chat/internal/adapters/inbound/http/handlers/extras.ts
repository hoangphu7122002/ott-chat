import { z } from 'zod';
import { appError, err, ErrorCode, invalid, ok, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  idSchema,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import { deleteConversationForUser } from '@chat/application/delete-conversation.js';
import { forwardMessage } from '@chat/application/forward-message.js';
import { getPinnedMessage, pinMessage, unpinMessage } from '@chat/application/pin-message.js';
import { setConversationPreferences } from '@chat/application/set-conversation-preferences.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { PinnedMessageDto } from '@chat/contract/api/message.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * Forward a message, pin a message, pin/mute a conversation — chat extras.
 *
 * - `POST /conversations/:id/messages/:messageId/forward`
 * - `GET | PUT | DELETE /conversations/:id/pin`
 * - `PUT /conversations/:id/preferences`
 * - `DELETE /conversations/:id` — delete from the caller's own list (BUG-010)
 *
 * Shape checks only; every rule is in the use case it calls. Same small
 * helpers as `reactions.ts` rather than an import from `../handlers.ts`, for
 * the reason that file's header gives.
 */

async function withCaller(
  deps: ChatDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

function requireParam(request: HttpRequest, name: string): Result<string, AppError> {
  const value = request.params[name];
  return value === undefined || value.length === 0
    ? err(appError(ErrorCode.Invalid, `missing ${name}`))
    : ok(value);
}

const bodyError = () => invalid('the request did not match the expected shape');

const forwardBodySchema = z.object({ targetConversationId: idSchema, clientMsgId: idSchema });
const pinBodySchema = z.object({ messageId: idSchema });
const preferencesBodySchema = z
  .object({
    pinned: z.boolean().optional(),
    muted: z.boolean().optional(),
    archived: z.boolean().optional(),
    markedUnread: z.boolean().optional(),
  })
  .refine(
    (body) =>
      body.pinned !== undefined ||
      body.muted !== undefined ||
      body.archived !== undefined ||
      body.markedUnread !== undefined,
  );

/** `POST …/messages/:messageId/forward` — 201 with the new message, as a send does. */
export async function postForwardMessage(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);

    const body = forwardBodySchema.safeParse(request.body);
    if (!body.success) return errorResponse(bodyError());

    const result = await forwardMessage(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        messages: deps.messages,
        events: deps.events,
        policy: deps.policy,
        bannedTerms: deps.bannedTerms,
        blocks: deps.blocks,
        friends: deps.friends,
        limiter: deps.limiter,
        clock: deps.clock,
      },
      {
        callerId: caller.userId,
        sourceConversationId: conversationId.value,
        messageId: messageId.value,
        targetConversationId: body.data.targetConversationId,
        clientMsgId: body.data.clientMsgId,
      },
    );
    return result.ok ? okResponse(toMessageDto(result.value), 201) : errorResponse(result.error);
  });
}

/** `GET …/pin` — `{ message }`, `null` when nothing (still) stands pinned. */
export async function getPin(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await getPinnedMessage(
      { conversations: deps.conversations, memberships: deps.memberships, messages: deps.messages },
      { conversationId: conversationId.value, callerId: caller.userId },
    );
    if (!result.ok) return errorResponse(result.error);
    const dto: PinnedMessageDto = {
      message: result.value === null ? null : toMessageDto(result.value),
    };
    return okResponse(dto);
  });
}

/** `PUT …/pin` `{ messageId }` — 204. */
export async function putPin(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const body = pinBodySchema.safeParse(request.body);
    if (!body.success) return errorResponse(bodyError());

    const result = await pinMessage(
      { transaction: deps.transaction, events: deps.events, clock: deps.clock, blocks: deps.blocks },
      { conversationId: conversationId.value, callerId: caller.userId, messageId: body.data.messageId },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}

/** `DELETE …/pin` — 204, also when nothing was pinned. */
export async function deletePin(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await unpinMessage(
      { transaction: deps.transaction, events: deps.events, clock: deps.clock, blocks: deps.blocks },
      { conversationId: conversationId.value, callerId: caller.userId },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}

/** `PUT …/preferences` `{ pinned?, muted?, archived?, markedUnread? }` — the caller's own, 204. */
export async function putPreferences(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.preferences === undefined) {
    return errorResponse(appError(ErrorCode.Internal, 'conversation preferences are not configured here'));
  }
  const { preferences } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const body = preferencesBodySchema.safeParse(request.body);
    if (!body.success) return errorResponse(bodyError());

    const result = await setConversationPreferences(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        preferences,
        clock: deps.clock,
        limiter: deps.limiter,
      },
      {
        conversationId: conversationId.value,
        callerId: caller.userId,
        pinned: body.data.pinned,
        muted: body.data.muted,
        archived: body.data.archived,
        markedUnread: body.data.markedUnread,
      },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}

/** `DELETE /conversations/:id` — hides it from the caller's list and clears their history; 204, also when already deleted. */
export async function deleteConversation(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.preferences === undefined) {
    return errorResponse(appError(ErrorCode.Internal, 'conversation preferences are not configured here'));
  }
  const { preferences } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await deleteConversationForUser(
      { conversations: deps.conversations, memberships: deps.memberships, preferences, clock: deps.clock },
      { conversationId: conversationId.value, callerId: caller.userId },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}
