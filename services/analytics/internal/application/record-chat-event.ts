import type { AppError, Result } from '@ott/kernel';
import { ok } from '@ott/kernel';
import type { AnalyticsWriter, RolledUpEvent } from './ports.js';

export interface RecordChatEventPorts {
  readonly analytics: AnalyticsWriter;
}

/**
 * FR-6 intake, the seam between the SQS entrypoint and the port: exists so a
 * future rule that isn't the adapter's business (e.g. ignoring an event type
 * this consumer doesn't roll up) has somewhere to live without growing
 * `entrypoints/sqs/main.ts`. Today it does exactly what `apply` does — see
 * `ports.ts` for why claim-and-increment is one atomic call rather than steps
 * this function would otherwise sequence itself.
 *
 * FR-6.6 (new registrations per day) is not handled here — it is a query over
 * `identity.profiles.created_at`, not an event.
 *
 * **A system message is not content, and is still applied** (D-121, D-150): it
 * is a group change published as `MessageSent` so `realtime` fans it out, not
 * something anyone sent — the writer counts no message for it (that would
 * inflate messages-per-day and every active user who renames a group). What it
 * does carry is who is in the group and who joined or left, so it is claimed
 * and handed to the writer like any event, which rolls up only that.
 *
 * **An edit is ignored, explicitly** (FR-5.12, D-149): `MessageEdited` changes
 * the text of a message already counted when it was sent, so rolling it up would
 * count one message twice. The parser already drops the type before it gets
 * here; this is the second lock, so a future wiring that hands a `ChatEvent`
 * straight in still cannot double-count.
 */
export const recordChatEvent = async (
  ports: RecordChatEventPorts,
  event: RolledUpEvent,
): Promise<Result<'applied' | 'duplicate' | 'ignored', AppError>> => {
  if (event.type === 'MessageEdited') return ok('ignored');
  return ports.analytics.apply(event);
};
