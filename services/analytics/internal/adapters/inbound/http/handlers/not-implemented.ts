import { appError, ErrorCode } from '@ott/kernel';
import { errorResponse, type HttpResponse } from '@ott/platform/http';

/**
 * A route that is declared but not yet built. Copied from chat's
 * `handlers/not-implemented.ts` rather than imported: a service may not
 * import another service's `internal/` (architecture rule 4) — only its
 * `contract/`. This is nine lines with nothing service-specific in it, so
 * copying it costs less than inventing a shared home for nine lines.
 *
 * 501 rather than 404: 404 says "there is no such thing here", which is false
 * and sends a client looking for a typo. 501 says "this exists and does not
 * work yet", which is true and names the ticket that will change it.
 */
export const notImplemented = (release: string, ticket: string): HttpResponse =>
  errorResponse(appError(ErrorCode.Internal, `not implemented yet — ${release}, ${ticket}`));
