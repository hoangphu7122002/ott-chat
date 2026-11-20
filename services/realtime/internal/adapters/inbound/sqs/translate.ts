import { z } from 'zod';
import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { DeliveredAdvancedEvent } from '@chat/contract/events/delivered-advanced.js';
import type { MessageEditedEvent } from '@chat/contract/events/message-edited.js';
import type { MessageRetractedEvent } from '@chat/contract/events/message-retracted.js';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { PollChangedEvent } from '@chat/contract/events/poll-changed.js';
import type { PresenceChangedEvent } from '@chat/contract/events/presence-changed.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { ReactionRemovedEvent } from '@chat/contract/events/reaction-removed.js';
import type { ReadAdvancedEvent } from '@chat/contract/events/read-advanced.js';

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

/**
 * D-129 — state the event carries so this consumer reads no other service's
 * tables. All optional: an event published before the cut-over still parses
 * and is acknowledged and ignored by the use case rather than failing the
 * batch.
 */
const memberIdsSchema = z.array(z.string());
const reactionsSchema = z.array(z.object({ userId: z.string(), code: z.string() }));

/**
 * The message is chat's own `MessageDto`, built by chat's publisher. Chat is
 * the trusted producer on this bus, so only the identity fields are checked
 * and the rest passes through untouched — re-validating every `MessageDto`
 * field here would duplicate (and drift from) `contract/api/message.ts`.
 */
const messageSchema = z
  .object({ id: z.string(), conversationId: z.string() })
  .passthrough() as unknown as z.ZodType<MessageDto>;

const messageSentSchema = envelopeSchema.extend({
  type: z.literal('MessageSent'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  // `system` (D-121) included: a group change reaches every member's open
  // sockets like any message. Realtime is the one consumer that acts on it.
  kind: z.enum(['text', 'image', 'video', 'document', 'audio', 'poll', 'system']),
  preview: z.string(),
  message: messageSchema.optional(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `MessageEdited` (FR-5.12) — the sender changed a message's text. Carries the
 * same `message` and `memberIds` a `MessageSent` does and is announced the same
 * way: the frame is the exact `MessageDto`, and a client replaces the message it
 * holds under that id (`merge`), so a changed message and a new one need no
 * separate frame.
 */
const messageEditedSchema = envelopeSchema.extend({
  type: z.literal('MessageEdited'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  message: messageSchema.optional(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `MessageRetracted` (BUG-009) — a message was withdrawn by its sender or by
 * moderation. Carries the retracted `message` and `memberIds` and is announced
 * as the same `message` frame. `retractedBy` and `reason` are optional on the
 * contract and not read here; they pass through unchecked.
 */
const messageRetractedSchema = envelopeSchema.extend({
  type: z.literal('MessageRetracted'),
  messageId: z.string(),
  conversationId: z.string(),
  seq: z.number().int().nonnegative(),
  retractedBy: z.string().optional(),
  reason: z.string().optional(),
  message: messageSchema.optional(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * Release #7, T1: `ReactionAdded` used to be ignored here — "realtime has
 * nothing to announce for a reaction, only a message" was true until that
 * ticket and is not anymore. `reaction` is validated as shape only; this
 * consumer never reads it: the whole reaction list the event carries
 * (`reactions`, D-129) is what gets rebroadcast.
 */
const reactionAddedSchema = envelopeSchema.extend({
  type: z.literal('ReactionAdded'),
  messageId: z.string(),
  conversationId: z.string(),
  reactorId: z.string(),
  recipientId: z.string(),
  reaction: z.string(),
  reactions: reactionsSchema.optional(),
  memberIds: memberIdsSchema.optional(),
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
 * consumer treats it **identically** to `ReactionAdded`: it rebuilds the
 * message's whole reaction summary from the event and rebroadcasts it, so which direction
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
  reactions: reactionsSchema.optional(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `PollChanged` (FR-5.17) — a vote or a close. Carries the poll's message (no tally) and
 * every live vote, so the whole tally is rebuilt per recipient, as a reaction summary is.
 */
const pollChangedSchema = envelopeSchema.extend({
  type: z.literal('PollChanged'),
  messageId: z.string(),
  conversationId: z.string(),
  actorId: z.string(),
  change: z.enum(['voted', 'closed']),
  message: messageSchema.optional(),
  votes: z.array(z.object({ userId: z.string(), optionId: z.string() })).optional(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `ReadAdvanced` (FR-3.7) — a member's read position moved forward. Realtime
 * rebroadcasts it as a `ReadFrame`; `memberIds` is the fan-out list (D-129).
 */
const readAdvancedSchema = envelopeSchema.extend({
  type: z.literal('ReadAdvanced'),
  conversationId: z.string(),
  readerId: z.string(),
  lastReadSeq: z.number().int().nonnegative(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `DeliveredAdvanced` (FR-3.7, D-165) — a member's device stored everything up
 * to a `seq`. Realtime rebroadcasts it as a `DeliveredFrame` to the other
 * members; `memberIds` is the fan-out list (D-129).
 */
const deliveredAdvancedSchema = envelopeSchema.extend({
  type: z.literal('DeliveredAdvanced'),
  conversationId: z.string(),
  userId: z.string(),
  lastDeliveredSeq: z.number().int().nonnegative(),
  memberIds: memberIdsSchema.optional(),
});

/**
 * `PresenceChanged` (FR-3.10, D-181) — a person's first connection opened or last one closed.
 * `audienceIds` is the list chat's publisher built after blocks and privacy (D-129); this
 * consumer only ever narrows it. Without it the event is acknowledged and sends nothing.
 */
const presenceChangedSchema = envelopeSchema.extend({
  type: z.literal('PresenceChanged'),
  userId: z.string(),
  online: z.boolean(),
  audienceIds: z.array(z.string()).optional(),
});

const ACTIONABLE_TYPES = new Set([
  'PresenceChanged',
  'MessageSent',
  'MessageEdited',
  'MessageRetracted',
  'ReactionAdded',
  'ReactionRemoved',
  'PollChanged',
  'ReadAdvanced',
  'DeliveredAdvanced',
]);

/**
 * zod reports an absent optional as `undefined`; the contract's optional
 * fields (exactOptionalPropertyTypes) want the key absent instead.
 */
const withoutUndefined = <T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };

const parseEvent = <T extends object>(schema: z.ZodType<T>, raw: unknown) => {
  const parsed = parseWith(schema, raw);
  return parsed.ok ? ok(withoutUndefined(parsed.value)) : parsed;
};

/**
 * Parses one SQS record's body into an event this consumer acts on, or
 * `'ignored'` for a recognisable-but-irrelevant event, or a failure for
 * anything that doesn't parse at all. The failure path is what feeds
 * `batchItemFailures` — a message that will never parse is retried until it
 * lands in the DLQ (NFR-15), same as any other poisoned record.
 */
export function parseEventBody(
  body: string,
): Result<
  | MessageSentEvent
  | MessageEditedEvent
  | MessageRetractedEvent
  | ReactionAddedEvent
  | ReactionRemovedEvent
  | PollChangedEvent
  | ReadAdvancedEvent
  | DeliveredAdvancedEvent
  | PresenceChangedEvent
  | 'ignored',
  AppError
> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return err(invalid('event body is not valid JSON'));
  }

  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && !ACTIONABLE_TYPES.has(loose.data.type)) return ok('ignored');
  if (loose.success && loose.data.type === 'MessageEdited') return parseEvent(messageEditedSchema, raw);
  if (loose.success && loose.data.type === 'MessageRetracted') return parseEvent(messageRetractedSchema, raw);
  if (loose.success && loose.data.type === 'ReactionAdded') return parseEvent(reactionAddedSchema, raw);
  if (loose.success && loose.data.type === 'ReactionRemoved') return parseEvent(reactionRemovedSchema, raw);
  if (loose.success && loose.data.type === 'PollChanged') return parseEvent(pollChangedSchema, raw);
  if (loose.success && loose.data.type === 'ReadAdvanced') return parseEvent(readAdvancedSchema, raw);
  if (loose.success && loose.data.type === 'DeliveredAdvanced') {
    return parseEvent(deliveredAdvancedSchema, raw);
  }
  if (loose.success && loose.data.type === 'PresenceChanged') return parseEvent(presenceChangedSchema, raw);

  return parseEvent(messageSentSchema, raw);
}

/**
 * Is this record a `PresenceChanged`? Read off the body without validating it, so the entrypoint
 * can start those records on their own (they may wait out a debounce) instead of holding the
 * messages queued behind them in the same batch.
 */
export function isPresenceRecord(body: string): boolean {
  try {
    const raw: unknown = JSON.parse(body);
    return typeof raw === 'object' && raw !== null && (raw as { type?: unknown }).type === 'PresenceChanged';
  } catch {
    return false;
  }
}
