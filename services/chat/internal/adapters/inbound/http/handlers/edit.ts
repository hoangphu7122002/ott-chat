import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { editMessage } from '@chat/application/edit-message.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { parseEditMessageBody } from '@chat/adapters/inbound/http/translate/request.js';
import { requireParam, respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * `PATCH /conversations/:id/messages/:messageId/body` — the sender changes the
 * text of a message they sent (FR-5.12).
 *
 * Its own path under the message, not a second meaning for
 * `PATCH …/messages/:messageId`, which is retraction and takes `{ reason? }`: one
 * route answering two different verbs of change by sniffing the body is how a
 * request meant as an edit gets read as a retraction. Callers are users only —
 * moderation withdraws content, it never rewrites it.
 *
 * Shape checks only; who may edit, the window, the policy and the mention rules
 * are `editMessage`'s. 200 with the updated `MessageDto` — the same shape every
 * other client receives over the socket and `/sync`.
 */
export async function patchMessageBody(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);

    const parsed = parseEditMessageBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await editMessage(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        messages: deps.messages,
        events: deps.events,
        policy: deps.policy,
        bannedTerms: deps.bannedTerms,
        clock: deps.clock,
        editWindowMs: deps.editWindowMs,
      },
      {
        conversationId: conversationId.value,
        messageId: messageId.value,
        editorId: caller.userId,
        body: parsed.value.body,
        ...(parsed.value.mentions === undefined ? {} : { mentions: parsed.value.mentions }),
      },
    );
    return respondFrom(result, (message) => okResponse(toMessageDto(message)));
  });
}
