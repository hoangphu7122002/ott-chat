import { err, forbidden, ok, uuidv7, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import type { ReadAdvancedEvent } from '@chat/contract/events/read-advanced.js';
import type {
  BlockChecker,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  ReadStateRepository,
} from './ports.js';
import { refuseAcrossBlock } from './refuse-across-block.js';

export interface MarkReadInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly seq: number;
}

/**
 * FR-3.7, FR-9.2 — moves the caller's own read high-water mark forward.
 *
 * The monotonic guarantee itself lives in `ReadStateRepository.markRead`
 * (one conditional UPDATE in SQL, see `ports.ts`) — this use case never reads
 * the current mark to compare it, it only decides *whether the caller may move
 * it at all*. That decision reads the caller's own membership row, never
 * trusted from the request, the same shape `readHistory` and `sendMessage`
 * use (AGENTS rule 12): a non-member or a removed member is refused, not
 * silently turned into a no-op.
 *
 * **Across a block the mark still moves but nothing is announced** (BUG-012,
 * D-120): the caller keeps their own unread count right, and the other person
 * gets no read receipt. Not an error — a thread opening must not fail.
 *
 * **Announces only a real advance.** The repository says whether the mark
 * moved; a replay or a lower `seq` publishes nothing. `events` is optional and
 * best-effort, same contract as `setReaction`'s: the mark is already committed
 * by the time `publish` runs, so a broken bus never turns a success into a
 * failed `Result`.
 */
export const markRead = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    readState: ReadStateRepository;
    events?: EventPublisher | undefined;
    /** BUG-012, D-120 — read receipts stop across a block. Absent fails closed for a direct conversation. */
    blocks?: BlockChecker | undefined;
    clock: Clock;
  },
  input: MarkReadInput,
): Promise<Result<void, AppError>> => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const marked = await ports.readState.markRead(input.conversationId, input.callerId, input.seq);
  if (!marked.ok) return marked;

  const { events } = ports;
  if (marked.value.advanced && events !== undefined) {
    const conversation = await ports.conversations.findById(input.conversationId);
    if (!conversation.ok) return ok(undefined);
    // Any refusal — a block, or an unconfigured check — means no receipt.
    const blocked = await refuseAcrossBlock(ports.blocks, conversation.value, input.callerId);
    if (!blocked.ok) return ok(undefined);

    const event: ReadAdvancedEvent = {
      type: 'ReadAdvanced',
      eventId: uuidv7(),
      occurredAt: ports.clock.now().toISOString(),
      conversationId: input.conversationId,
      readerId: input.callerId,
      lastReadSeq: input.seq,
    };
    await events.publish(event).catch(() => {
      // The port's contract already says a failed publish must not reach this
      // function's `Result`; this covers an adapter that throws outright.
    });
  }

  return ok(undefined);
};
