import {
  err,
  forbidden,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import type { DeliveredAdvancedEvent } from '@chat/contract/events/delivered-advanced.js';
import type {
  BlockChecker,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  ReadStateRepository,
} from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';
import { refuseAcrossBlock } from './refuse-across-block.js';

export interface MarkDeliveredInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly seq: number;
}

/**
 * FR-3.7, D-165 — moves the caller's own **delivery** high-water mark forward:
 * "a device of mine has stored everything up to `seq`". The client sends it
 * after a message reached it by push or by sync, debounced and only forward,
 * whether or not the conversation is on screen — that is the whole difference
 * from a read.
 *
 * Same shape as `markRead` (`mark-read.ts`), on purpose: separate marks with
 * separate columns (D-09), the same authorisation question (the caller's own
 * live membership, AGENTS rule 12; a former member of D-163 is refused), the
 * same "announce only a real advance", the same block rule.
 *
 * **Across a block in a direct conversation the mark still moves but nothing is
 * announced** (D-159): the reader keeps their own state right, the other person
 * learns nothing about a person who blocked them. Not an error.
 *
 * `events` is optional and best-effort: the mark is committed before `publish`
 * runs, so a broken bus never turns a success into a failed `Result`.
 */
export const markDelivered = async (
  ports: {
    memberships: MembershipRepository;
    readState: ReadStateRepository;
    conversations: ConversationRepository;
    events?: EventPublisher | undefined;
    /** D-159 — absent fails closed for a direct conversation: the mark moves, nothing is announced. */
    blocks?: BlockChecker | undefined;
    clock: Clock;
    limiter?: RateLimiter | undefined;
  },
  input: MarkDeliveredInput,
): Promise<Result<void, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.deliver, input.callerId);
  if (!limited.ok) return limited;

  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const marked = await ports.readState.markDelivered(input.conversationId, input.callerId, input.seq);
  if (!marked.ok) return marked;

  const { events } = ports;
  if (!marked.value.advanced || events === undefined) return ok(undefined);

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return ok(undefined);
  // Any refusal — a block, or an unconfigured check — means nothing is announced.
  const blocked = await refuseAcrossBlock(ports.blocks, conversation.value, input.callerId);
  if (!blocked.ok) return ok(undefined);

  const event: DeliveredAdvancedEvent = {
    type: 'DeliveredAdvanced',
    eventId: uuidv7(),
    occurredAt: ports.clock.now().toISOString(),
    conversationId: input.conversationId,
    userId: input.callerId,
    lastDeliveredSeq: input.seq,
  };
  await events.publish(event).catch(() => {
    // The port's contract already says a failed publish must not reach this
    // function's `Result`; this covers an adapter that throws outright.
  });

  return ok(undefined);
};
