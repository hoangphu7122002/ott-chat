import type { ApiError } from '@web/api';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';

/**
 * What the conversation pane says when its first page of history cannot be
 * read. The server's answer decides whether there is a conversation here at
 * all: a 403 is "not yours" (UC-01 3b — the membership check reads chat's own
 * table), a 400/404 is "no such conversation". Either way there is nothing to
 * show and nothing to send into, so the pane shows this instead of an empty
 * list and a live composer. A failure that never reached the server is `null`:
 * the conversation may well exist, and the socket's reconnect refetches.
 *
 * **It answers a `FailureText`, not a sentence (T22).** Two of the three
 * outcomes are *this client's* verdict about a status code, so they are
 * catalogue keys and the view picks the language. The third is whatever the
 * server said, in the server's own words, and is quoted rather than translated.
 * A model that handed back a finished English sentence would have been the one
 * place a second language could never reach.
 */
export function describeLoadFailure(error: ApiError): FailureText | null {
  switch (error.status) {
    case undefined:
      return null;
    case 403:
      return { key: 'thread.notMember' };
    case 400:
    case 404:
      return { key: 'thread.notFound' };
    default:
      return error.status >= 500 ? null : apiErrorText(error);
  }
}
