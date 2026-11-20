import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { PollRepository } from '@chat/application/ports.js';
import type { PollVoteRowDto } from '@chat/contract/api/poll.js';
import { isPollClosed } from '@chat/domain/poll.js';
import type { Executor } from './executor.js';
import { toMessage } from './rows.js';
import { messages, pollVotes } from './schema.js';

/** Postgres `unique_violation`. */
const UNIQUE_VIOLATION = '23505';

const isUniqueViolation = (error: unknown, depth = 0): boolean => {
  if (typeof error !== 'object' || error === null || depth > 3) return false;
  if ((error as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
  return isUniqueViolation((error as { cause?: unknown }).cause, depth + 1);
};

/** Thrown inside the transaction to roll it back with a specific answer. */
class Refused extends Error {
  constructor(readonly appError: AppError) {
    super(appError.message);
  }
}

/**
 * Takes `db` as a constructor argument, like every repository here (never a module singleton).
 *
 * Votes are rows of `(message_id, voter_id, option_id)`, unique as a triple (D-105). Withdrawn or
 * changed votes are **soft-deleted** (`deleted_at`, AGENTS rule 7) and a later vote for the same
 * option revives the row, which is why the insert is an upsert: the unique key is what makes the
 * write idempotent, and `ON CONFLICT` is what keeps a concurrent insert of the same row from ever
 * surfacing as an error. Anything that still raises `unique_violation` is answered as CONFLICT,
 * a thing the client may retry, never INTERNAL.
 */
export const createPollRepository = (db: Executor): PollRepository => ({
  async setVotes(messageId, voterId, optionIds, now) {
    try {
      await db.transaction(async (tx) => {
        // The poll's row lock serialises every vote and close on this poll. Votes on one poll
        // are rare and short, and a lock per *poll* — not per voter — is what also makes "is it
        // still open?" and "write the votes" one atomic decision.
        const locked = await tx
          .select({ messages })
          .from(messages)
          .where(and(eq(messages.id, messageId), isNull(messages.deletedAt)))
          .for('update')
          .limit(1);
        const row = locked[0]?.messages;
        if (row === undefined) throw new Refused(appError(ErrorCode.NotFound, 'message not found'));
        const poll = toMessage(row, null, null, null).poll;
        if (poll === undefined || poll === null || row.retractedAt !== null) {
          throw new Refused(appError(ErrorCode.Invalid, 'that message is not an open poll'));
        }
        if (isPollClosed(poll, now)) throw new Refused(appError(ErrorCode.Conflict, 'this poll is closed'));

        const mine = await tx
          .select({ optionId: pollVotes.optionId })
          .from(pollVotes)
          .where(
            and(
              eq(pollVotes.messageId, messageId),
              eq(pollVotes.voterId, voterId),
              isNull(pollVotes.deletedAt),
            ),
          );
        const held = new Set(mine.map((vote) => vote.optionId));
        const wanted = new Set(optionIds);

        const withdrawn = [...held].filter((id) => !wanted.has(id));
        if (withdrawn.length > 0) {
          await tx
            .update(pollVotes)
            .set({ deletedAt: now.toISOString() })
            .where(
              and(
                eq(pollVotes.messageId, messageId),
                eq(pollVotes.voterId, voterId),
                inArray(pollVotes.optionId, withdrawn),
                isNull(pollVotes.deletedAt),
              ),
            );
        }

        for (const optionId of [...wanted].filter((id) => !held.has(id))) {
          await tx
            .insert(pollVotes)
            .values({ messageId, voterId, optionId, createdAt: now.toISOString(), deletedAt: null })
            .onConflictDoUpdate({
              target: [pollVotes.messageId, pollVotes.voterId, pollVotes.optionId],
              set: { deletedAt: null, createdAt: now.toISOString() },
            });
        }
      });
      return ok(undefined);
    } catch (error) {
      return failure('setVotes', error);
    }
  },

  async votesFor(messageIds) {
    if (messageIds.length === 0) return ok(new Map());
    try {
      const rows = await db
        .select({ messageId: pollVotes.messageId, userId: pollVotes.voterId, optionId: pollVotes.optionId })
        .from(pollVotes)
        .where(and(inArray(pollVotes.messageId, [...messageIds]), isNull(pollVotes.deletedAt)));
      const byMessage = new Map<string, PollVoteRowDto[]>();
      for (const row of rows) {
        const list = byMessage.get(row.messageId) ?? [];
        list.push({ userId: row.userId, optionId: row.optionId });
        byMessage.set(row.messageId, list);
      }
      return ok(byMessage);
    } catch (error) {
      return err(toAppError('votesFor', error));
    }
  },

  async close(messageId, now) {
    try {
      // `coalesce` keeps the first close time, so closing twice is the same as closing once.
      await db
        .update(messages)
        .set({ pollClosedAt: sql`coalesce(${messages.pollClosedAt}, ${now.toISOString()}::timestamptz)` })
        .where(and(eq(messages.id, messageId), eq(messages.kind, 'poll'), isNull(messages.deletedAt)));
      return ok(undefined);
    } catch (error) {
      return failure('close', error);
    }
  },
});

const failure = (context: string, error: unknown): Result<never, AppError> => {
  if (error instanceof Refused) return err(error.appError);
  if (isUniqueViolation(error)) {
    return err(appError(ErrorCode.Conflict, 'your vote changed at the same time; try again'));
  }
  return err(toAppError(context, error));
};
