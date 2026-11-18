import { describe, expect, it } from 'vitest';
import { systemClock } from '@ott/kernel';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { pinMessage, unpinMessage } from '@chat/application/pin-message.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import { addTestMember, createTestDirectConversation, createTestMessage, db, testUserId } from './support.js';

/**
 * A block check inside a transaction must read **through the transaction**.
 *
 * The pool is `max: 1` (one connection per Lambda container). A use case that
 * checks blocks from inside `TransactionRunner.run` with a checker built on the
 * pool asks for a connection the transaction is holding, and waits for it until
 * the Lambda times out. Only a **direct** conversation checks blocks, and
 * `pinMessage`/`unpinMessage` did so inside their transaction: pinning in a
 * direct conversation hung. Found by the call log's integration test (D-153);
 * `GroupStores.blocks` is the fix. Without it this file times out.
 */
const ports = {
  transaction: createTransactionRunner(db),
  blocks: createBlockChecker(db),
  clock: systemClock,
};

describe('pin and unpin in a direct conversation', () => {
  it('do not wait forever for the one pooled connection their own transaction holds', async () => {
    const an = testUserId();
    const binh = testUserId();
    const conversation = await createTestDirectConversation({ directKey: directKeyFor(an, binh) });
    await addTestMember(conversation.id, an);
    await addTestMember(conversation.id, binh);
    const message = await createTestMessage(conversation.id, { senderId: an });

    const pinned = await pinMessage(ports, {
      conversationId: conversation.id,
      callerId: an,
      messageId: message.id,
    });
    const unpinned = await unpinMessage(ports, { conversationId: conversation.id, callerId: binh });

    expect(pinned.ok).toBe(true);
    expect(unpinned.ok).toBe(true);
  });
});
