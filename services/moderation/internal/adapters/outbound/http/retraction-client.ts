import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { RetractionClient } from '@moderation/application/ports.js';

/**
 * Without a limit a hung chat holds the consumer until the Lambda times out —
 * with the whole SQS batch behind it. 10 s leaves room for a chat cold start (Neon wake plus Lambda init); a
 * timeout is reported as a failure, so the record is retried like any other.
 */
export const RETRACT_TIMEOUT_MS = 10_000;

/**
 * Calls chat's own retraction capability — never chat's tables — over HTTP,
 * the same cross-service shape rule 4 pushes any inter-service call into.
 *
 * `PATCH /api/v1/conversations/:id/messages/:messageId` mirrors chat's own
 * `PATCH /conversations/:id` convention (`patchConversation`, rename). Every
 * non-2xx response becomes an `AppError` rather than a silently swallowed
 * success — `moderateMessage` needs that to report the record as a batch item
 * failure.
 *
 * **`baseUrl` is CloudFront, not chat's API Gateway** (D-98). Chat rejects any
 * request that did not come through the edge (D-99), and CloudFront adds that
 * header itself — so going through the front door means moderation needs one
 * secret rather than two. The extra hop costs a few milliseconds on a
 * background consumer that nobody is waiting for.
 *
 * The service token (D-115) says *who* is calling, which the origin-verify
 * header does not: without it, anything that reached the origin could retract
 * anyone's message.
 *
 * `fetchImpl` is constructor-injected, never `globalThis.fetch` read
 * directly, so this adapter is testable without a network (same reason
 * `db`/`verifyAccessToken` are always parameters, never module singletons).
 */
export const createHttpRetractionClient = (deps: {
  readonly baseUrl: string;
  readonly serviceToken: string;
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
            headers: {
              'content-type': 'application/json',
              'x-ott-service-token': deps.serviceToken,
            },
            body: JSON.stringify({ reason }),
            signal: AbortSignal.timeout(RETRACT_TIMEOUT_MS),
          },
        );
      } catch (error) {
        // A timeout is a retryable failure, the same as a network error: the
        // caller returns it, the record fails its batch item, SQS redelivers.
        if (error instanceof Error && error.name === 'TimeoutError') {
          return err(
            appError(ErrorCode.Unavailable, `retract: chat did not answer in ${RETRACT_TIMEOUT_MS} ms`),
          );
        }
        const message = error instanceof Error ? error.message : 'unknown network error';
        return err(appError(ErrorCode.Internal, `retract: ${message}`));
      }

      if (response.status >= 200 && response.status < 300) return ok(undefined);

      // Distinguished from every other failure so the *use case* can decide
      // what it means, rather than this adapter deciding for it — see
      // `moderateMessage`, which treats it as done rather than as a retry.
      if (response.status === 404) return err(appError(ErrorCode.NotFound, 'message not found'));

      // 401/403 is a misconfiguration, not a transient fault, and it will
      // still be one on the fourth delivery — so these four deliveries are
      // spent for nothing. Surfaced as an error anyway, because the DLQ is the
      // only thing that makes a broken consumer visible at all, and a wrong
      // service token should be loud rather than quietly dropping moderation.
      return err(appError(ErrorCode.Internal, `retract: chat responded ${response.status}`));
    },
  };
};
