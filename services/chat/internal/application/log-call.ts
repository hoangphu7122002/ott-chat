import {
  err,
  forbidden,
  invalid,
  notFound,
  ok,
  type AppError,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { createCallLog, type CallMedia, type CallOutcome } from '@chat/domain/call.js';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';
import { ChatRate, takeRate } from './rate-rules.js';
import { refuseAcrossBlock } from './refuse-across-block.js';
import type { BlockChecker } from './ports.js';

export interface LogCallInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly callId: string;
  readonly media: CallMedia;
  readonly outcome: CallOutcome;
  readonly durationSec: number;
}

export type LogCallPorts = GroupChangePorts & {
  readonly blocks?: BlockChecker | undefined;
  readonly limiter?: RateLimiter | undefined;
};

/**
 * FR-14.2, D-153 — write the call log: one **system message** in the direct
 * conversation ("Voice call, 3:12", "Missed call"), through the same
 * transaction-and-publish path every group change takes (D-121), so it takes a
 * `seq` and reaches both people through history, `/sync` and the socket with no
 * new event.
 *
 * **Written once, by the caller's client.** The server cannot: it relays
 * signals statelessly and never sees a call begin or end. The caller is the one
 * party that always knows the outcome (answered, declined, no answer), so it
 * posts the log and the callee never does.
 *
 * **Idempotent on `callId`**, which doubles as the message's `client_msg_id`:
 * a retry (a flaky network, a tab closing and a reconnect) finds the line
 * already there and writes nothing. The `actorId` is the poster — the caller —
 * and the duration is the caller's own clock; neither is verified, and the
 * worst a member can do with them is write a wrong line into a conversation
 * they are already in, bounded by `chat.callLog`.
 *
 * Direct conversations only, between two live members, and not across a block
 * (D-120).
 */
export const logCall = async (ports: LogCallPorts, input: LogCallInput): Promise<Result<void, AppError>> => {
  const log = createCallLog(input);
  if (!log.ok) return log;

  const limited = await takeRate(ports.limiter, ChatRate.callLog, input.callerId);
  if (!limited.ok) return limited;

  return commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));
    if (conversation.value.directKey === null)
      return err(invalid('a call log belongs to a direct conversation'));

    const member = await stores.memberships.find(input.conversationId, input.callerId);
    if (!member.ok) return member;
    if (member.value === null || isMembershipDeleted(member.value)) {
      return err(forbidden('not a member of this conversation'));
    }

    const blocked = await refuseAcrossBlock(
      stores.blocks ?? ports.blocks,
      conversation.value,
      input.callerId,
    );
    if (!blocked.ok) return blocked;

    const existing = await stores.messages.findByClientMsgId(input.conversationId, log.value.callId);
    if (!existing.ok) return existing;
    if (existing.value !== null)
      return ok({ value: undefined, conversationId: input.conversationId, event: null });

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: {
        type: 'call_ended',
        actorId: input.callerId,
        callId: log.value.callId,
        media: log.value.media,
        outcome: log.value.outcome,
        durationSec: log.value.durationSec,
      },
    });
  });
};
