import { z } from 'zod';
import { ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';

/**
 * The one event media acts on: an account was deleted (D-147). Everything else
 * on the topic is acknowledged and ignored, never failed (F-19).
 */
const accountDeletedSchema = z.object({
  type: z.literal('AccountDeleted'),
  eventId: z.string(),
  occurredAt: z.string(),
  userId: z.string(),
});

const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

export const parseAccountDeleted = (raw: unknown): Result<AccountDeletedEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && loose.data.type !== 'AccountDeleted') return ok('ignored');
  return parseWith(accountDeletedSchema, raw);
};
