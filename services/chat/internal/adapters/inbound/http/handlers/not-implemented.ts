import { ErrorCode } from '@ott/kernel';
import { statusForError, type HttpResponse } from '@ott/platform/http';

/**
 * A route that is declared but not yet built.
 *
 * 501 rather than 404: the difference matters to whoever is calling. 404 says
 * "there is no such thing here", which is false and sends a client looking for a
 * typo. 501 says "this exists and does not work yet", which is true and names
 * the ticket that will change it.
 */
export const notImplemented = (release: string, ticket: string): HttpResponse =>
  // Built by hand, not through `errorResponse`: that one replaces every
  // INTERNAL message with a generic one (W-14), and this message is meant to
  // be read — it names the ticket, and contains nothing internal.
  ({
    status: statusForError(ErrorCode.Internal),
    body: { error: { code: ErrorCode.Internal, message: `not implemented yet — ${release}, ${ticket}` } },
  });
