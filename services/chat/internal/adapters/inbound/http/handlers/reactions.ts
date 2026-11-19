import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  noContentResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import { removeReaction } from '@chat/application/remove-reaction.js';
import { setReaction } from '@chat/application/set-reaction.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseSetReactionBody } from '@chat/adapters/inbound/http/translate/request.js';

/**
 * Reactions on a message (FR-5.5) — **release #7 owns this file**.
 *
 * - `PUT /conversations/:id/messages/:messageId/reactions` — set the caller's
 *   reaction. **PUT, not POST**, because `(message_id, user_id)` is the table's
 *   primary key: one reaction per person per message, so tapping a second emoji
 *   replaces the first. The schema already carries that rule and D-105 kept the
 *   key precisely because it is a mechanism rather than something code repeats
 * - `DELETE …/reactions` — remove the caller's own
 *
 * The **code** is stored (`heart`), never the character: an emoji is a rendering
 * decision, and one frozen into the data cannot be counted by type (FR-6.5).
 *
 * Both publish `ReactionAdded`, which release #5's T0 already defined and the
 * notification consumer already coalesces for FR-8.2.
 *
 * **Neither route answers a body.** The realtime `ReactionFrame` this ticket's
 * fan-out publishes is the channel a client learns the new aggregate through
 * (eventual, same as a sent message reaching another device — HANDOFF's
 * ~2.2s number) — 204 says only "recorded", which is all an HTTP response
 * needs to say.
 *
 * Small helpers below (`withCaller`, `requireParam`) are copied from
 * `../handlers.ts` rather than imported from it: that file is untouched by
 * both releases running alongside this one (`handlers/README.md`), and its
 * helpers are not exported.
 *
 * `deps.reactions` is optional on purpose (`../types.ts`): an environment
 * without a `ReactionRepository` configured yet must keep answering 501,
 * never crash at module load.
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

const notConfigured = (): HttpResponse =>
  errorResponse(
    appError(ErrorCode.Internal, 'not implemented yet — release #7, reactions store not configured'),
  );

export async function putReaction(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.reactions === undefined) return notConfigured();
  const { reactions } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);

    const parsed = parseSetReactionBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await setReaction(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        messages: deps.messages,
        reactions,
        events: deps.events,
        blocks: deps.blocks,
        limiter: deps.limiter,
        clock: deps.clock,
      },
      {
        conversationId: conversationId.value,
        messageId: messageId.value,
        callerId: caller.userId,
        code: parsed.value.code,
      },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}

export async function deleteReaction(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.reactions === undefined) return notConfigured();
  const { reactions } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);

    const result = await removeReaction(
      {
        conversations: deps.conversations,
        memberships: deps.memberships,
        messages: deps.messages,
        reactions,
        events: deps.events,
        blocks: deps.blocks,
        clock: deps.clock,
      },
      { conversationId: conversationId.value, messageId: messageId.value, callerId: caller.userId },
    );
    return result.ok ? noContentResponse() : errorResponse(result.error);
  });
}
