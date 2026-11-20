import { z } from 'zod';
import { ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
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
    // D-173: absent on an event from before the toggles; the writer reads that as shown.
    showReadReceipts: z.boolean().optional(),
    showLastSeen: z.boolean().optional(),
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
  z.object({
    ...envelope,
    type: z.literal('FriendshipChanged'),
    requestId: z.string(),
    fromUserId: z.string(),
    toUserId: z.string(),
    status: z.string(),
    deletedAt: z.string().nullable(),
  }),
]);

const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

const DIRECTORY_TYPES = new Set(['ProfileChanged', 'AdminChanged', 'BlockChanged', 'FriendshipChanged']);

const accountDeletedSchema = z.object({
  ...envelope,
  type: z.literal('AccountDeleted'),
  userId: z.string(),
});

/** What chat's consumer acts on: identity's snapshots (D-129) and the start of an account deletion (D-147). */
export type ChatConsumedEvent =
  | { readonly stream: 'directory'; readonly event: DirectoryEvent }
  | { readonly stream: 'accountDeleted'; readonly event: AccountDeletedEvent };

export const parseConsumedEvent = (raw: unknown): Result<ChatConsumedEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && loose.data.type === 'AccountDeleted') {
    const parsed = parseWith(accountDeletedSchema, raw);
    return parsed.ok ? ok({ stream: 'accountDeleted', event: parsed.value }) : parsed;
  }
  const directory = parseDirectoryEvent(raw);
  if (!directory.ok) return directory;
  return ok(directory.value === 'ignored' ? 'ignored' : { stream: 'directory', event: directory.value });
};

export const parseDirectoryEvent = (raw: unknown): Result<DirectoryEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && !DIRECTORY_TYPES.has(loose.data.type)) return ok('ignored');
  return parseWith(directoryEventSchema, raw);
};
