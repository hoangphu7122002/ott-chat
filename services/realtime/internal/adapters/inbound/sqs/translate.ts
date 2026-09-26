import { z } from 'zod';
import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';

/**
 * Shape only — same split `notification`'s `translate.ts` makes: whether
 * this is JSON this consumer's contract recognises at all. What a valid
 * message kind looks like is a business rule and belongs elsewhere, not
 * here.
 *
 * Assumes the SQS message body is the event JSON directly — i.e. the
 * SNS→SQS subscription has `RawMessageDelivery: true` (T5's job, already
 * true for every consumer on this bus).
 */
const envelopeSchema = z.object({ eventId: z.string(), occurredAt: z.string() });

const messageSentSchema = envelopeSchema.extend({
  type: z.literal('MessageSent'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  kind: z.enum(['text', 'image', 'video', 'document']),
  preview: z.string(),
});

/**
 * Release #7, T1: `ReactionAdded` used to be ignored here — "realtime has
 * nothing to announce for a reaction, only a message" was true until this
 * ticket and is not anymore. `reaction` is validated as shape only (a
 * non-empty string, same trust boundary `messageSentSchema.kind` uses for an
 * enum): `removeReaction` publishes this same event type with `reaction: ''`
 * (`services/chat/internal/application/remove-reaction.ts`), and this
 * consumer does not need the code at all — `handleReactionAdded` re-reads
 * `chat.reactions` fresh rather than trusting anything on the event.
 */
const reactionAddedSchema = envelopeSchema.extend({
  type: z.literal('ReactionAdded'),
  messageId: z.string(),
  conversationId: z.string(),
  reactorId: z.string(),
  recipientId: z.string(),
  reaction: z.string(),
});

/**
 * Just enough to read `type` off anything that at least parses as an object
 * with a string envelope — used to tell "malformed" apart from "an event
 * type this consumer does not act on at all" (forward-compatibility for a
 * future event type, not for either of the two below).
 */
const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

const ACTIONABLE_TYPES = new Set(['MessageSent', 'ReactionAdded']);

/**
 * Parses one SQS record's body into an event this consumer acts on, or
 * `'ignored'` for a recognisable-but-irrelevant event, or a failure for
 * anything that doesn't parse at all. The failure path is what feeds
 * `batchItemFailures` — a message that will never parse is retried until it
 * lands in the DLQ (NFR-15), same as any other poisoned record.
 */
export function parseEventBody(
  body: string,
): Result<MessageSentEvent | ReactionAddedEvent | 'ignored', AppError> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return err(invalid('event body is not valid JSON'));
  }

  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && !ACTIONABLE_TYPES.has(loose.data.type)) return ok('ignored');
  if (loose.success && loose.data.type === 'ReactionAdded') return parseWith(reactionAddedSchema, raw);

  return parseWith(messageSentSchema, raw);
}
