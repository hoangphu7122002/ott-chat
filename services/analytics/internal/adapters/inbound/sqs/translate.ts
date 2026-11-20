import { z } from 'zod';
import { ok } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
import type { AnalyticsMessageSent, DirectoryEvent, RolledUpEvent } from '@analytics/application/ports.js';
import { membershipChangeOf, type MessageFacts } from '@analytics/domain/message-facts.js';

/**
 * Shape only — is this a `ChatEvent` at all. A queue delivers whatever chat
 * published, but this consumer has no compile-time guarantee the two sides
 * agree, so the boundary checks (rule 6's "AWS stays at the edge" cousin:
 * "another service's contract stays a runtime guess until it is checked").
 * A record that fails this becomes one `batchItemFailures` entry, not a
 * crashed batch — the "poison one record" shape every consumer follows.
 */
const envelope = { eventId: z.string(), occurredAt: z.string() };

/**
 * The few fields of `MessageSentEvent.message` (chat's `MessageDto`) analytics
 * reads (D-150) — never the whole DTO, and `.catch(undefined)` so a `message`
 * of a shape this consumer does not expect costs the extra figures, not the
 * event: the event itself is what the daily counts need.
 */
const messageFactsSchema = z
  .object({
    replyTo: z.object({}).passthrough().optional(),
    forwarded: z.boolean().optional(),
    mentions: z.array(z.object({ userId: z.string() }).passthrough()).optional(),
    media: z.object({ sizeBytes: z.number() }).passthrough().optional(),
    system: z
      .object({ type: z.string(), userIds: z.array(z.string()).optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();

const messageSentSchema = z.object({
  ...envelope,
  type: z.literal('MessageSent'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  // `system` (D-121) parses, so it is acknowledged rather than sent to the
  // DLQ; `recordChatEvent` is what ignores it.
  kind: z.enum(['text', 'image', 'video', 'document', 'audio', 'poll', 'system']),
  preview: z.string(),
  message: messageFactsSchema.optional().catch(undefined),
  memberIds: z.array(z.string()).optional().catch(undefined),
  mentionedUserIds: z.array(z.string()).optional().catch(undefined),
});

const reactionAddedSchema = z.object({
  ...envelope,
  type: z.literal('ReactionAdded'),
  messageId: z.string(),
  conversationId: z.string(),
  reactorId: z.string(),
  recipientId: z.string(),
  reaction: z.string(),
});

const chatEventSchema = z.discriminatedUnion('type', [messageSentSchema, reactionAddedSchema]);

// The snapshots analytics keeps a copy of (D-129, D-130). Nullable fields are
// `nullable()`, not `optional()`: the outbox triggers always write the key.
const profileChangedSchema = z.object({
  ...envelope,
  type: z.literal('ProfileChanged'),
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});

const adminChangedSchema = z.object({
  ...envelope,
  type: z.literal('AdminChanged'),
  userId: z.string(),
  email: z.string(),
  isAdmin: z.boolean(),
});

const conversationChangedSchema = z.object({
  ...envelope,
  type: z.literal('ConversationChanged'),
  conversationId: z.string(),
  kind: z.enum(['direct', 'group']),
  name: z.string().nullable(),
  ownerId: z.string().nullable(),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});

const directoryEventSchema = z.discriminatedUnion('type', [
  profileChangedSchema,
  adminChangedSchema,
  conversationChangedSchema,
]);

const DIRECTORY_TYPES = new Set(['ProfileChanged', 'AdminChanged', 'ConversationChanged']);

/**
 * Just enough to read `type` off anything that parses as an object, so
 * "malformed" can be told apart from "an event this consumer does not roll
 * up". Same shape `notification` and `realtime` already use.
 */
const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

const ROLLED_UP_TYPES = new Set(['MessageSent', 'ReactionAdded']);

type ParsedChatEvent = z.infer<typeof chatEventSchema>;
type ParsedMessageSent = z.infer<typeof messageSentSchema>;

/** What a message says about itself that analytics counts (D-150); `undefined` when `message` was absent. */
const factsOf = (parsed: ParsedMessageSent): MessageFacts | undefined => {
  const { message } = parsed;
  if (message === undefined) return undefined;
  const mentioned = new Set(
    message.mentions?.map((mention) => mention.userId) ?? parsed.mentionedUserIds ?? [],
  );
  return {
    isReply: message.replyTo !== undefined,
    forwarded: message.forwarded === true,
    mentionedUserIds: [...mentioned],
    mediaBytes: message.media?.sizeBytes ?? 0,
    membership:
      message.system === undefined
        ? null
        : membershipChangeOf(
            message.system.type,
            message.system.userIds?.length ?? 0,
            parsed.memberIds?.length,
          ),
  };
};

const toMessageSent = (parsed: ParsedMessageSent): AnalyticsMessageSent => {
  const facts = factsOf(parsed);
  const { memberIds } = parsed;
  return {
    eventId: parsed.eventId,
    occurredAt: parsed.occurredAt,
    type: parsed.type,
    messageId: parsed.messageId,
    conversationId: parsed.conversationId,
    senderId: parsed.senderId,
    kind: parsed.kind,
    preview: parsed.preview,
    ...(memberIds === undefined ? {} : { memberIds }),
    ...(facts === undefined ? {} : { facts }),
  };
};

const toRolledUp = (parsed: ParsedChatEvent): RolledUpEvent =>
  parsed.type === 'MessageSent' ? toMessageSent(parsed) : parsed;

/**
 * One record's body as an event this consumer rolls up, or `'ignored'`.
 *
 * **`'ignored'` is new, and it was a latent defect before it existed.** This
 * parser enumerated exactly two arms and failed on anything else, so the
 * first event type added to `ChatEvent` would have been reported as a batch
 * item failure, redelivered four times and parked in the DLQ — with nothing
 * about analytics wrong. `ReactionRemoved` (release #8) is that event, and
 * `notification` and `realtime` both already handled the case.
 *
 * Release #5's T0 wrote that "a third event later is an addition to this
 * union, never a breaking change to either arm". True of the type. It was
 * not true of this file.
 */
export type AnalyticsEvent =
  | { readonly stream: 'accountDeleted'; readonly event: AccountDeletedEvent }
  | { readonly stream: 'rollup'; readonly event: RolledUpEvent }
  | { readonly stream: 'directory'; readonly event: DirectoryEvent };

const accountDeletedSchema = z.object({
  ...envelope,
  type: z.literal('AccountDeleted'),
  userId: z.string(),
});

export const parseAnalyticsEvent = (raw: unknown): Result<AnalyticsEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && loose.data.type === 'AccountDeleted') {
    const parsed = parseWith(accountDeletedSchema, raw);
    return parsed.ok ? ok({ stream: 'accountDeleted', event: parsed.value }) : parsed;
  }
  if (loose.success && DIRECTORY_TYPES.has(loose.data.type)) {
    const parsed = parseWith(directoryEventSchema, raw);
    return parsed.ok ? ok({ stream: 'directory', event: parsed.value }) : parsed;
  }
  if (loose.success && !ROLLED_UP_TYPES.has(loose.data.type)) return ok('ignored');
  const parsed = parseWith(chatEventSchema, raw);
  return parsed.ok ? ok({ stream: 'rollup', event: toRolledUp(parsed.value) }) : parsed;
};
