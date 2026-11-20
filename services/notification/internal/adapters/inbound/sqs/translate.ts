import { z } from 'zod';
import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';

/**
 * Shape only — the same split `identity`'s `translate/request.ts` makes:
 * whether this is JSON this consumer's contract recognises at all. What a
 * valid preview or reaction code looks like is a business rule and belongs
 * in `domain/`, not here.
 *
 * Assumes the SQS message body is the event JSON directly — i.e. the SNS→SQS
 * subscription has `RawMessageDelivery: true` (T5's job to configure; T6's
 * end-to-end proof is what catches it if that assumption is wrong).
 */
const envelopeSchema = z.object({ eventId: z.string(), occurredAt: z.string() });

const messageSentSchema = envelopeSchema.extend({
  type: z.literal('MessageSent'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  // `system` (D-121) parses, so it is acknowledged rather than sent to the
  // DLQ; `handleMessageSent` is what ignores it.
  kind: z.enum(['text', 'image', 'video', 'document', 'audio', 'poll', 'system']),
  preview: z.string(),
  // D-129 — every current member, the sender included. Optional so a thin
  // event from before the cut-over still parses; `handleMessageSent`
  // acknowledges and ignores it.
  memberIds: z.array(z.string()).optional(),
  // FR-5.13 — who the message @mentions; absent for an ordinary message.
  mentionedUserIds: z.array(z.string()).optional(),
  // D-189 — who may be sent a phone notification, and the title to show. Optional: an event
  // from before D-189 parses, and gets no push.
  pushAudienceIds: z.array(z.string()).optional(),
  senderName: z.string().nullable().optional(),
});

const reactionAddedSchema = envelopeSchema.extend({
  type: z.literal('ReactionAdded'),
  messageId: z.string(),
  conversationId: z.string(),
  reactorId: z.string(),
  recipientId: z.string(),
  reaction: z.string(),
});

// D-147 — the start of an account deletion; this service erases what is addressed to the user.
const accountDeletedSchema = envelopeSchema.extend({
  type: z.literal('AccountDeleted'),
  userId: z.string(),
});

const knownEventSchema = z.discriminatedUnion('type', [messageSentSchema, reactionAddedSchema]);

/**
 * Just enough to read `type` off anything that at least parses as an object
 * with a string envelope — used to tell "malformed" apart from "a future
 * event type this consumer doesn't handle yet". `ChatEvent` is a closed union
 * today (`MessageSent` | `ReactionAdded`), but the contract's own docs say a
 * third member is an additive change, never a breaking one — so an unknown
 * `type` here is forward compatibility, not corruption.
 */
const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

/**
 * Parses one SQS record's body into a `ChatEvent` this consumer acts on, or
 * `'ignored'` for a recognisable-but-irrelevant event, or a failure for
 * anything that doesn't parse at all. The failure path is what feeds
 * `batchItemFailures` — a message that will never parse is retried until it
 * lands in the DLQ (NFR-15), same as any other poisoned record.
 */
export function parseEventBody(body: string): Result<ChatEvent | AccountDeletedEvent | 'ignored', AppError> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return err(invalid('event body is not valid JSON'));
  }

  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && loose.data.type === 'AccountDeleted') {
    return parseWith(accountDeletedSchema, raw);
  }
  if (loose.success && loose.data.type !== 'MessageSent' && loose.data.type !== 'ReactionAdded') {
    return ok('ignored');
  }

  const parsed = parseWith(knownEventSchema, raw);
  if (!parsed.ok) return parsed;
  // zod reports an absent optional as `undefined`; the contract's `memberIds?`
  // (exactOptionalPropertyTypes) wants the key absent instead.
  const { memberIds, mentionedUserIds, pushAudienceIds, senderName, ...event } =
    parsed.value as typeof parsed.value & {
      memberIds?: string[] | undefined;
      mentionedUserIds?: string[] | undefined;
      pushAudienceIds?: string[] | undefined;
      senderName?: string | null | undefined;
    };
  return ok({
    ...event,
    ...(memberIds === undefined ? {} : { memberIds }),
    ...(mentionedUserIds === undefined ? {} : { mentionedUserIds }),
    ...(pushAudienceIds === undefined ? {} : { pushAudienceIds }),
    ...(senderName === undefined ? {} : { senderName }),
  });
}
