import { ErrorCode } from '@ott/kernel';
import { statusForError, type HttpResponse } from '@ott/platform/http';

/**
 * A route that is declared but not yet built. Copied from chat's
 * `handlers/not-implemented.ts` rather than imported: a service may not
 * import another service's `internal/` (architecture rule 4) — only its
 * `contract/`. This is nine lines with nothing service-specific in it, so
 * copying it costs less than inventing a shared home for nine lines.
 *
 * The intent is a 501, not a 404: 404 says "there is no such thing here",
 * which is false and sends a client looking for a typo, where this says "this
 * exists and does not work yet" and names the ticket that will change it.
 * `ErrorCode.Internal` is what actually reaches the wire, though — `respond.ts`
 * has no `ErrorCode` that maps to 501, so this answers **500** today
 * (`routes.test.ts` asserts that, not 501). Inherited from chat's copy of this
 * file rather than fixed here: correcting the status-code table is a platform
 * change with its own blast radius across every service, not this seam
 * ticket's to make.
 */
export const notImplemented = (release: string, ticket: string): HttpResponse =>
  // Built by hand, not through `errorResponse`: that one replaces every
  // INTERNAL message with a generic one (W-14), and this message is meant to
  // be read — it names the ticket, and contains nothing internal.
  ({
    status: statusForError(ErrorCode.Internal),
    body: { error: { code: ErrorCode.Internal, message: `not implemented yet — ${release}, ${ticket}` } },
  });
