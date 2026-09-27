import type { ApiError } from '@web/api';

/**
 * What the conversation pane says when its first page of history cannot be
 * read. The server's answer decides whether there is a conversation here at
 * all: a 403 is "not yours" (UC-01 3b — the membership check reads chat's own
 * table), a 400/404 is "no such conversation". Either way there is nothing to
 * show and nothing to send into, so the pane shows this instead of an empty
 * list and a live composer. A failure that never reached the server is `null`:
 * the conversation may well exist, and the socket's reconnect refetches.
 */
export function describeLoadFailure(error: ApiError): string | null {
  switch (error.status) {
    case undefined:
      return null;
    case 403:
      return 'You are not a member of this conversation.';
    case 400:
    case 404:
      return 'This conversation does not exist.';
    default:
      return error.status >= 500 ? null : error.message;
  }
}
