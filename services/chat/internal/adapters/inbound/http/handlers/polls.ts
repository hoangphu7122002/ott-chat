import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { closePoll } from '@chat/application/close-poll.js';
import { votePoll } from '@chat/application/vote-poll.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseVotePollBody } from '@chat/adapters/inbound/http/translate/request.js';
import { requireParam, respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';

/**
 * Polls (FR-5.17, D-179).
 *
 * - `PUT /conversations/:id/messages/:messageId/poll/votes` `{ optionIds }` — set the
 *   caller's whole choice. **PUT**, because the body replaces the previous vote:
 *   casting, changing and withdrawing (`[]`) are one idempotent operation.
 * - `POST …/poll/close` — the creator closes the poll.
 *
 * Both answer 200 with the poll **as the caller now sees it** (a `PollDto`): unlike a
 * reaction, a voter wants their own tally back at once, and the realtime `poll` frame
 * is what tells everyone else. 409 means the poll is closed.
 *
 * `deps.polls` is optional like `deps.reactions`: an environment not given a
 * `PollRepository` answers 500 here and serves every other route.
 */
const notConfigured = (): HttpResponse =>
  errorResponse(appError(ErrorCode.Internal, 'polls are not configured in this environment'));

const pollPorts = (deps: ChatDeps, polls: NonNullable<ChatDeps['polls']>) => ({
  conversations: deps.conversations,
  memberships: deps.memberships,
  messages: deps.messages,
  polls,
  events: deps.events,
  blocks: deps.blocks,
  limiter: deps.limiter,
  clock: deps.clock,
});

export async function putPollVotes(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.polls === undefined) return notConfigured();
  const { polls } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);
    const parsed = parseVotePollBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await votePoll(pollPorts(deps, polls), {
      conversationId: conversationId.value,
      messageId: messageId.value,
      callerId: caller.userId,
      optionIds: parsed.value.optionIds,
    });
    return respondFrom(result, (poll) => okResponse(poll));
  });
}

export async function postPollClose(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.polls === undefined) return notConfigured();
  const { polls } = deps;

  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const messageId = requireParam(request, 'messageId');
    if (!messageId.ok) return errorResponse(messageId.error);

    const result = await closePoll(pollPorts(deps, polls), {
      conversationId: conversationId.value,
      messageId: messageId.value,
      callerId: caller.userId,
    });
    return respondFrom(result, (poll) => okResponse(poll));
  });
}
