import { z } from 'zod';
import { invalid } from '@ott/kernel';
import {
  authenticate,
  checkServiceToken,
  errorResponse,
  okResponse,
  serviceTokenRejected,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { retractMessage, type Retractor } from '@chat/application/retract-message.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * A reason is required from a service and refused from a user. FR-7.2 says
 * moderation tells the sender why; FR-5.6 gives a user no such obligation, and
 * accepting a reason from one would let anyone attach arbitrary text to their
 * own retraction for every reader to see.
 */
const bodySchema = z.object({ reason: z.string().min(1).max(500).optional() });

/**
 * `PATCH /conversations/:id/messages/:messageId` — retract a message
 * (FR-5.6, FR-7.2).
 *
 * The only route in this system with two kinds of caller, which is why it does
 * not use `handlers.ts`'s `withCaller`:
 *
 * - **A user**, with a bearer token, retracting their own message.
 * - **`moderation`**, with a service token, retracting a violating one
 *   (D-115). It reaches this route through CloudFront like every other caller
 *   (D-98), so the origin-verify check (D-99) is already satisfied by the time
 *   this runs and moderation needs no copy of that secret.
 *
 * An *invalid* service token is rejected outright rather than falling through
 * to bearer authentication: a caller that claimed to be a service and was
 * wrong should be told no, not handed a 401 about a bearer token it never
 * offered.
 */
export async function patchMessage(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const conversationId = request.params['id'];
  const messageId = request.params['messageId'];
  if (conversationId === undefined || messageId === undefined) {
    return errorResponse(invalid('conversationId and messageId are required'));
  }

  const parsed = bodySchema.safeParse(request.body ?? {});
  if (!parsed.success) return errorResponse(invalid('the request did not match the expected shape'));

  const by = await identify(deps, request, parsed.data.reason);
  if (!by.ok) return errorResponse(by.error);

  const result = await retractMessage(
    { conversations: deps.conversations, messages: deps.messages, events: deps.events, clock: deps.clock },
    { conversationId, messageId, by: by.value },
  );

  return result.ok ? okResponse(toMessageDto(result.value)) : errorResponse(result.error);
}

/** Which of the two callers this is, and whether they brought what their kind requires. */
async function identify(
  deps: ChatDeps,
  request: HttpRequest,
  reason: string | undefined,
): Promise<{ ok: true; value: Retractor } | { ok: false; error: ReturnType<typeof invalid> }> {
  switch (checkServiceToken(request, deps.serviceToken)) {
    case 'invalid':
      return { ok: false, error: serviceTokenRejected() };

    case 'service':
      if (reason === undefined) {
        return { ok: false, error: invalid('a service retraction must say why') };
      }
      return { ok: true, value: { kind: 'service', reason } };

    case 'absent': {
      if (reason !== undefined) {
        // Not silently ignored: a caller who sent a reason believed it would
        // be recorded, and dropping it quietly would make a retraction look
        // explained when it is not.
        return { ok: false, error: invalid('only a service may give a reason for a retraction') };
      }
      const caller = await authenticate(request, deps.verifyAccessToken);
      if (!caller.ok) return { ok: false, error: caller.error };
      return { ok: true, value: { kind: 'user', userId: caller.value.userId } };
    }
  }
}
