import { z } from 'zod';
import { parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';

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
  kind: z.enum(['text', 'image', 'video', 'document']),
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

export const parseChatEvent = (raw: unknown): Result<ChatEvent, AppError> => parseWith(chatEventSchema, raw);
