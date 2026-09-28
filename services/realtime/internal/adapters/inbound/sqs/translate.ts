import { z } from 'zod';
import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { ReactionRemovedEvent } from '@chat/contract/events/reaction-removed.js';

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
  // `system` (D-121) included: a group change reaches every member's open
  // sockets like any message. Realtime is the one consumer that acts on it.
  kind: z.enum(['text', 'image', 'video', 'document', 'system']),
  preview: z.string(),
});

/**
 * Release #7, T1: `ReactionAdded` used to be ignored here — "realtime has
 * nothing to announce for a reaction, only a message" was true until that
 * ticket and is not anymore. `reaction` is validated as shape only; this
 * consumer never reads it, because `handleReactionChanged` re-reads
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

/**
 * `ReactionRemoved` (release #8) — a reactor took their reaction back. This
 * consumer treats it **identically** to `ReactionAdded`: it re-reads the
 * message's whole reaction summary and rebroadcasts it, so which direction
 * the change went is not information it needs.
 *
 * That is also why the two are separate event types rather than one with an
 * empty code. Realtime not caring about the difference is a fact about
 * realtime; `analytics` and `notification` both care, and a publisher on a
 * shared bus does not get to shape an event around whichever subscriber it
 * happened to be thinking about (`contract/events/reaction-removed.ts`).
 */
const reactionRemovedSchema = envelopeSchema.extend({
  type: z.literal('ReactionRemoved'),
  messageId: z.string(),
  conversationId: z.string(),
  reactorId: z.string(),
  recipientId: z.string(),
});

const ACTIONABLE_TYPES = new Set(['MessageSent', 'ReactionAdded', 'ReactionRemoved']);

/**
 * Parses one SQS record's body into an event this consumer acts on, or
 * `'ignored'` for a recognisable-but-irrelevant event, or a failure for
 * anything that doesn't parse at all. The failure path is what feeds
 * `batchItemFailures` — a message that will never parse is retried until it
 * lands in the DLQ (NFR-15), same as any other poisoned record.
 */
export function parseEventBody(
  body: string,
): Result<MessageSentEvent | ReactionAddedEvent | ReactionRemovedEvent | 'ignored', AppError> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return err(invalid('event body is not valid JSON'));
  }

  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && !ACTIONABLE_TYPES.has(loose.data.type)) return ok('ignored');
  if (loose.success && loose.data.type === 'ReactionAdded') return parseWith(reactionAddedSchema, raw);
  if (loose.success && loose.data.type === 'ReactionRemoved') return parseWith(reactionRemovedSchema, raw);

  return parseWith(messageSentSchema, raw);
}
