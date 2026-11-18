import { z } from 'zod';
import { ok, type AppError, type Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import { ACCOUNT_DELETION_STEPS } from '@identity/contract/api/account-deletion.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

/**
 * What identity's consumer reads off the event bus (D-147): the services'
 * reports on an account deletion. Everything else on the topic — its own
 * snapshots, chat's events — is acknowledged and ignored, never failed: a type
 * this consumer does not know is not a broken message (F-19).
 */
const stepReportedSchema = z.object({
  type: z.literal('AccountDeletionStepReported'),
  eventId: z.string(),
  occurredAt: z.string(),
  userId: z.string(),
  step: z.enum(ACCOUNT_DELETION_STEPS),
  outcome: z.enum(['done', 'failed']),
  reason: z.string().nullable(),
});

const looseEnvelopeSchema = z.object({ type: z.string() }).passthrough();

export const parseStepReport = (
  raw: unknown,
): Result<AccountDeletionStepReportedEvent | 'ignored', AppError> => {
  const loose = looseEnvelopeSchema.safeParse(raw);
  if (loose.success && loose.data.type !== 'AccountDeletionStepReported') return ok('ignored');
  return parseWith(stepReportedSchema, raw);
};
