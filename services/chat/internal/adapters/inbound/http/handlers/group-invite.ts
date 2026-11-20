import {
  errorResponse,
  noContentResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { createGroupInvite, getGroupInvite, revokeGroupInvite } from '@chat/application/group-invite.js';
import { joinGroupByInvite } from '@chat/application/join-group-by-invite.js';
import type {
  CreatedGroupInviteDto,
  GroupInviteStateDto,
  JoinGroupResponse,
} from '@chat/contract/api/group-invite.js';
import { requireParam, respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import { toGroupInviteDto } from '@chat/adapters/inbound/http/translate/dto.js';
import { parseCreateGroupInviteBody } from '@chat/adapters/inbound/http/translate/request.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * A group's invite link (F2, FR-2.12, D-176). **Nothing here logs, and no error
 * built here carries the token** — it travels only in the path of the join call
 * and in the body of the one reply that made it.
 */

const manage = (deps: ChatDeps) => ({
  transaction: deps.transaction,
  clock: deps.clock,
  limiter: deps.limiter,
});

/** `POST /conversations/:id/invite` → 201 `CreatedGroupInviteDto`. Owner only; regenerates. */
export async function postGroupInvite(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);
    const parsed = parseCreateGroupInviteBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await createGroupInvite(manage(deps), {
      conversationId: conversationId.value,
      callerId: caller.userId,
      expiresInDays: parsed.value.expiresInDays,
      maxUses: parsed.value.maxUses,
    });
    return respondFrom(result, (created) => {
      const body: CreatedGroupInviteDto = { ...toGroupInviteDto(created), token: created.token };
      return okResponse(body, 201);
    });
  });
}

/** `GET /conversations/:id/invite` → `GroupInviteStateDto`. Owner only; never the token. */
export async function getGroupInviteState(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await getGroupInvite(manage(deps), {
      conversationId: conversationId.value,
      callerId: caller.userId,
    });
    return respondFrom(result, (view) => {
      const body: GroupInviteStateDto = { invite: view === null ? null : toGroupInviteDto(view) };
      return okResponse(body);
    });
  });
}

/** `DELETE /conversations/:id/invite` → 204. Owner only; idempotent; removes nobody. */
export async function deleteGroupInvite(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const conversationId = requireParam(request, 'id');
    if (!conversationId.ok) return errorResponse(conversationId.error);

    const result = await revokeGroupInvite(manage(deps), {
      conversationId: conversationId.value,
      callerId: caller.userId,
    });
    return respondFrom(result, noContentResponse);
  });
}

/** `POST /conversations/join/:token` → 200 `JoinGroupResponse`. One 404 for every unusable link. */
export async function postJoinByInvite(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await joinGroupByInvite(
      {
        transaction: deps.transaction,
        events: deps.events,
        outboxRelay: deps.outboxRelay,
        clock: deps.clock,
        limiter: deps.limiter,
        blocks: deps.blocks,
      },
      { token: request.params['token'], callerId: caller.userId },
    );
    return respondFrom(result, (joined) => {
      const body: JoinGroupResponse = joined;
      return okResponse(body);
    });
  });
}
