import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { RetractionClient } from '@moderation/application/ports.js';

/**
 * Calls chat's own retraction capability — never chat's tables — over HTTP,
 * the same cross-service shape rule 4 pushes any inter-service call into.
 *
 * `PATCH /api/v1/conversations/:id/messages/:messageId` mirrors chat's own
 * `PATCH /conversations/:id` convention (`patchConversation`, rename). It
 * does **not exist on chat yet** — FR-5.6 (retract your own message) was
 * never built; see the follow-up ticket linked from this PR. Every non-2xx
 * response here, including the 404 a real call gets today, becomes an
 * `AppError` rather than a silently swallowed success — `moderateMessage`
 * needs that to report the record as a batch item failure.
 *
 * `fetchImpl` is constructor-injected, never `globalThis.fetch` read
 * directly, so this adapter is testable without a network (same reason
 * `db`/`verifyAccessToken` are always parameters, never module singletons).
 */
export const createHttpRetractionClient = (deps: {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
}): RetractionClient => {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    async retract(
      conversationId: string,
      messageId: string,
      reason: string,
    ): Promise<Result<void, AppError>> {
      let response: Response;
      try {
        response = await fetchImpl(
          `${deps.baseUrl}/api/v1/conversations/${conversationId}/messages/${messageId}`,
          {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reason }),
          },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown network error';
        return err(appError(ErrorCode.Internal, `retract: ${message}`));
      }

      if (response.status >= 200 && response.status < 300) return ok(undefined);
      if (response.status === 404) return err(appError(ErrorCode.NotFound, 'message not found'));
      return err(appError(ErrorCode.Internal, `retract: chat responded ${response.status}`));
    },
  };
};
