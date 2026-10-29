import { z } from 'zod';
import { ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { DirectoryEvent } from '@chat/application/ports.js';

/**
 * What chat's consumer reads off the event bus (D-129): identity's snapshots.
 * Everything else on the topic — chat's own events among them — is
 * acknowledged and ignored, never failed: a type this consumer does not know is
 * not a broken message (F-19).
 *
 * Nullable fields are `nullable()`, not `optional()`: the outbox triggers
 * always write the key.
 */
const envelope = { eventId: z.string(), occurredAt: z.string() };

const directoryEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...envelope,
    type: z.literal('ProfileChanged'),
    userId: z.string(),
    email: z.string(),
    displayName: z.string(),
    avatarUrl: z.string().nullable(),
    createdAt: z.string(),
    deletedAt: z.string().nullable(),
  }),
  z.object({
    ...envelope,
    type: z.literal('AdminChanged'),
    userId: z.string(),
    email: z.string(),
    isAdmin: z.boolean(),
  }),
  z.object({
    ...envelope,
    type: z.literal('BlockChanged'),
    blockerId: z.string(),
    blockedId: z.string(),
    deletedAt: z.string().nullable(),
  }),
]);

const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

const DIRECTORY_TYPES = new Set(['ProfileChanged', 'AdminChanged', 'BlockChanged']);

export const parseDirectoryEvent = (raw: unknown): Result<DirectoryEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && !DIRECTORY_TYPES.has(loose.data.type)) return ok('ignored');
  return parseWith(directoryEventSchema, raw);
};
