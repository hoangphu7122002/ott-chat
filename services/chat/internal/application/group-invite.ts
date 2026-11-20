import {
  appError,
  ErrorCode,
  err,
  forbidden,
  notFound,
  ok,
  randomUrlToken,
  uuidv7,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { createInviteTerms, type GroupInvite, type InviteTermsInput } from '@chat/domain/group-invite.js';
import type { GroupInviteRepository, GroupStores, TransactionRunner } from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';

/**
 * F2, FR-2.12, D-176 — the owner's side of a group invite link: make or
 * regenerate it, look at it, revoke it. The joining side is `join-group-by-invite.ts`.
 *
 * One transaction each, on the transaction's stores: the owner check, the
 * invite write and (for regenerate) retiring the old link commit together.
 */

type ManagePorts = {
  readonly transaction: TransactionRunner;
  readonly clock: Clock;
  readonly limiter?: RateLimiter | undefined;
};

/** What the owner is shown about their link. **Never the token** — see `CreatedGroupInvite`. */
export interface GroupInviteView {
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly maxUses: number | null;
  readonly useCount: number;
  /** `true` once it can no longer be used for a reason other than revocation (expired or used up). */
  readonly usable: boolean;
}

/** The one moment the token exists outside the joiner's hands: in the reply to the call that made it. */
export interface CreatedGroupInvite extends GroupInviteView {
  readonly token: string;
}

export interface CreateGroupInviteInput extends InviteTermsInput {
  readonly conversationId: string;
  readonly callerId: string;
}

const viewOf = (invite: GroupInvite, now: Date): GroupInviteView => ({
  createdAt: invite.createdAt,
  expiresAt: invite.expiresAt,
  maxUses: invite.maxUses,
  useCount: invite.useCount,
  usable:
    (invite.expiresAt === null || invite.expiresAt.getTime() > now.getTime()) &&
    (invite.maxUses === null || invite.useCount < invite.maxUses),
});

/**
 * Only a live group's **owner** manages its link. Someone who is not a member
 * gets the same 404 as an unknown group (the route must not confirm a group
 * exists); a member who is not the owner gets 403.
 */
const requireOwner = async (
  stores: GroupStores,
  conversationId: string,
  callerId: string,
): Promise<Result<GroupInviteRepository, AppError>> => {
  if (stores.invites === undefined)
    return err(appError(ErrorCode.Internal, 'invite links are not configured'));

  const conversation = await stores.conversations.findById(conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value) || conversation.value.kind.value !== 'group') {
    return err(notFound('conversation'));
  }
  const membership = await stores.memberships.find(conversationId, callerId);
  if (!membership.ok) return membership;
  if (membership.value === null) return err(notFound('conversation'));
  if (conversation.value.ownerId !== callerId) {
    return err(forbidden('only the owner may manage the invite link'));
  }
  return ok(stores.invites);
};

/**
 * Make the group's link, or regenerate it: any live link is retired in the same
 * transaction, so the old URL stops working at once. The token — 192 bits from
 * the CSPRNG — is returned **only here**; the store keeps its hash.
 */
export const createGroupInvite = async (
  ports: ManagePorts,
  input: CreateGroupInviteInput,
): Promise<Result<CreatedGroupInvite, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.inviteManage, input.callerId);
  if (!limited.ok) return limited;

  const now = ports.clock.now();
  const terms = createInviteTerms(input, now);
  if (!terms.ok) return terms;

  const token = randomUrlToken();
  return ports.transaction.run<CreatedGroupInvite>(async (stores) => {
    const invites = await requireOwner(stores, input.conversationId, input.callerId);
    if (!invites.ok) return invites;

    const stored = await invites.value.replaceActive(
      {
        id: uuidv7(),
        conversationId: input.conversationId,
        createdBy: input.callerId,
        createdAt: now,
        expiresAt: terms.value.expiresAt,
        maxUses: terms.value.maxUses,
      },
      token,
      now,
    );
    if (!stored.ok) return stored;
    return ok({ ...viewOf(stored.value, now), token });
  });
};

/** The owner looks at the current link's terms and use count; `null` when there is none. No token. */
export const getGroupInvite = async (
  ports: ManagePorts,
  input: { conversationId: string; callerId: string },
): Promise<Result<GroupInviteView | null, AppError>> =>
  ports.transaction.run<GroupInviteView | null>(async (stores) => {
    const invites = await requireOwner(stores, input.conversationId, input.callerId);
    if (!invites.ok) return invites;
    const live = await invites.value.findLiveForGroup(input.conversationId);
    if (!live.ok) return live;
    return ok(live.value === null ? null : viewOf(live.value, ports.clock.now()));
  });

/**
 * Revoke the link. Idempotent — revoking when there is none succeeds — and it
 * **does not remove anyone**: people who joined stay members (FR-2.4 is the way
 * to remove one).
 */
export const revokeGroupInvite = async (
  ports: ManagePorts,
  input: { conversationId: string; callerId: string },
): Promise<Result<void, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.inviteManage, input.callerId);
  if (!limited.ok) return limited;

  return ports.transaction.run<void>(async (stores) => {
    const invites = await requireOwner(stores, input.conversationId, input.callerId);
    if (!invites.ok) return invites;
    const revoked = await invites.value.revokeForGroup(input.conversationId, ports.clock.now());
    return revoked.ok ? ok(undefined) : revoked;
  });
};
