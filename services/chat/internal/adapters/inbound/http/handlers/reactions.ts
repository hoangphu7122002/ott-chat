import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * Reactions on a message (FR-5.5) — **release #7 owns this file**.
 *
 * What these will do (see `docs/plan/release-7-signals.md`):
 *
 * - `PUT /conversations/:id/messages/:messageId/reactions` — set the caller's
 *   reaction. **PUT, not POST**, because `(message_id, user_id)` is the table's
 *   primary key: one reaction per person per message, so tapping a second emoji
 *   replaces the first. The schema already carries that rule and D-105 kept the
 *   key precisely because it is a mechanism rather than something code repeats
 * - `DELETE …/reactions` — remove the caller's own
 *
 * The **code** is stored (`heart`), never the character: an emoji is a rendering
 * decision, and one frozen into the data cannot be counted by type (FR-6.5).
 *
 * Both publish `ReactionAdded`, which release #5's T0 already defined and the
 * notification consumer already coalesces for FR-8.2.
 */
export async function putReaction(): Promise<HttpResponse> {
  return notImplemented('release #7', 'set reaction');
}

export async function deleteReaction(): Promise<HttpResponse> {
  return notImplemented('release #7', 'remove reaction');
}
