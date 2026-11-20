import { err, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { GroupStores, TransactionRunner } from '@chat/application/ports.js';
import { createBlockChecker } from './block-checker.js';
import { createConversationRepository } from './conversation-repository.js';
import { createGroupInviteRepository } from './group-invite-repository.js';
import { createMembershipRepository } from './membership-repository.js';
import { createMessageRepository } from './message-repository.js';

/**
 * D-121 — `TransactionRunner` on one Postgres transaction. The stores handed
 * to `work` are the ordinary repositories, built on the transaction instead
 * of the pool, so a group change and its system message are the same
 * queries they always were, committed together.
 *
 * `work` answers with a `Result`, not an exception, so an error `Result` is
 * turned into a rollback here (`tx.rollback()` throws drizzle's rollback
 * error, which is caught below and replaced by the `Result` that caused it).
 * A thrown error rolls back too, and becomes a failed `Result`.
 *
 * Under Supavisor's transaction-mode pooler a transaction holds its one
 * connection until it ends, which holds regardless of pool size, so work inside `run` must read through the
 * transaction's stores, never a pool-built checker (see
 * `pin-in-direct-conversation.test.ts`, which pins the pool to one connection).
 */
export const createTransactionRunner = (db: Database): TransactionRunner => ({
  async run<T>(work: (stores: GroupStores) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>> {
    let outcome: Result<T, AppError> | undefined;
    try {
      await db.transaction(async (tx) => {
        outcome = await work({
          conversations: createConversationRepository(tx),
          memberships: createMembershipRepository(tx),
          messages: createMessageRepository(tx),
          blocks: createBlockChecker(tx),
          invites: createGroupInviteRepository(tx),
        });
        if (!outcome.ok) tx.rollback();
      });
    } catch (error) {
      if (outcome !== undefined && !outcome.ok) return outcome;
      return err(toAppError('transaction', error));
    }
    return outcome ?? err(toAppError('transaction', new Error('transaction produced no result')));
  },
});
