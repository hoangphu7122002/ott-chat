import { z } from 'zod';
import { ok } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
import type { DirectoryEvent } from '@analytics/application/ports.js';

/**
 * Shape only — is this a `ChatEvent` at all. A queue delivers whatever chat
 * published, but this consumer has no compile-time guarantee the two sides
 * agree, so the boundary checks (rule 6's "AWS stays at the edge" cousin:
 * "another service's contract stays a runtime guess until it is checked").
 * A record that fails this becomes one `batchItemFailures` entry, not a
 * crashed batch — the "poison one record" shape every consumer follows.
 */
const envelope = { eventId: z.string(), occurredAt: z.string() };

const messageSentSchema = z.object({
  ...envelope,
  type: z.literal('MessageSent'),
  messageId: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  // `system` (D-121) parses, so it is acknowledged rather than sent to the
  // DLQ; `recordChatEvent` is what ignores it.
  kind: z.enum(['text', 'image', 'video', 'document', 'system']),
  preview: z.string(),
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
  | { readonly stream: 'rollup'; readonly event: ChatEvent }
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
  return parsed.ok ? ok({ stream: 'rollup', event: parsed.value }) : parsed;
};
