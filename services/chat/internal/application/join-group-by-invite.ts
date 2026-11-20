import {
  appError,
  ErrorCode,
  err,
  looksLikeUrlToken,
  notFound,
  ok,
  type AppError,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { inviteState, inviteUnusable, removedFromGroupError } from '@chat/domain/group-invite.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';
import { currentHeadSeq } from './head-seq.js';
import type { BlockChecker } from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';

export interface JoinGroupByInviteInput {
  /** What the link carried. `unknown`: it comes off a URL, so its shape is checked here, not trusted. */
  readonly token: unknown;
  readonly callerId: string;
}

export interface JoinedGroup {
  readonly conversationId: string;
  /** `false` when the caller was already in the group: nothing changed and no use was counted. */
  readonly joined: boolean;
}

type Ports = GroupChangePorts & {
  readonly limiter?: RateLimiter | undefined;
  /** Fallback when the transaction's stores carry no block checker (fakes). */
  readonly blocks?: BlockChecker | undefined;
};

/**
 * F2, FR-2.12, D-176 — join a group by its invite link.
 *
 * - **One refusal for an unusable link** (`inviteUnusable`, 404): never issued,
 *   wrong shape, revoked, expired, used up, its group deleted — and a joiner the
 *   owner has blocked (a block is not announced, D-120). Nothing tells them apart.
 * - **Someone the owner removed is refused** with 403 `REMOVED_FROM_GROUP`: they
 *   know, and the owner can add them back (`add-member`). Someone who *left*
 *   may rejoin, and is revived exactly as `add-member` does (D-163).
 * - **Idempotent for members**: already in the group → success, no use counted, no
 *   second system message — even on a link that has since filled up.
 * - **The invite row is locked first** (`for update`), so two people — or one
 *   person tapping twice — joining at once are serialised; the use is then counted
 *   by one conditional UPDATE (`consume`), so the limit holds even if the lock did not.
 * - The new member's `joinedAtSeq` is the head at the moment of joining (FR-4.3),
 *   from `memberships.add`, and a `member_joined` line is the last write (D-121).
 *
 * Every attempt counts against `chat.inviteJoin`, hit or miss — it is the brake
 * on guessing, and it runs before the token is looked at.
 */
export const joinGroupByInvite = async (
  ports: Ports,
  input: JoinGroupByInviteInput,
): Promise<Result<JoinedGroup, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.inviteJoin, input.callerId);
  if (!limited.ok) return limited;

  const token = input.token;
  if (!looksLikeUrlToken(token)) return err(inviteUnusable());

  return commitGroupChange<JoinedGroup>(ports, async (stores, now) => {
    if (stores.invites === undefined) {
      return err(appError(ErrorCode.Internal, 'invite links are not configured'));
    }

    const invite = await stores.invites.lockByToken(token);
    if (!invite.ok) return invite;
    if (invite.value === null) return err(inviteUnusable());

    const state = inviteState(invite.value, now);
    if (state === 'revoked' || state === 'expired') return err(inviteUnusable());

    const conversationId = invite.value.conversationId;
    const conversation = await stores.conversations.findById(conversationId);
    if (!conversation.ok) {
      return conversation.error.code === ErrorCode.NotFound ? err(inviteUnusable()) : conversation;
    }
    if (isDeleted(conversation.value) || conversation.value.kind.value !== 'group') {
      return err(inviteUnusable());
    }

    const existing = await stores.memberships.findIncludingFormer(conversationId, input.callerId);
    if (!existing.ok) return existing;
    if (existing.value !== null && !isMembershipDeleted(existing.value)) {
      return ok({ value: { conversationId, joined: false }, conversationId, event: null });
    }

    if (state === 'exhausted') return err(inviteUnusable());
    if (
      existing.value !== null &&
      existing.value.removedBy !== null &&
      existing.value.removedBy !== undefined
    ) {
      return err(removedFromGroupError());
    }

    // The owner has blocked this person, or they have blocked the owner: not announced, so a 404.
    const ownerId = conversation.value.ownerId;
    const blocks = stores.blocks ?? ports.blocks;
    if (blocks === undefined) return err(appError(ErrorCode.Internal, 'block check is not configured'));
    if (ownerId !== null) {
      const blocked = await blocks.blockedBetween(ownerId, input.callerId);
      if (!blocked.ok) return blocked;
      if (blocked.value) return err(inviteUnusable());
    }

    const consumed = await stores.invites.consume(invite.value.id, now);
    if (!consumed.ok) return consumed;
    if (!consumed.value) return err(notFound('invite'));

    const head = await currentHeadSeq(stores.messages, conversationId);
    if (!head.ok) return head;
    const added = await stores.memberships.add(
      conversationId,
      input.callerId,
      { value: 'member' },
      head.value,
      now,
    );
    if (!added.ok) return added;

    return ok({
      value: { conversationId, joined: true },
      conversationId,
      event: { type: 'member_joined', actorId: input.callerId },
    });
  });
};
