import { ok, type AppError, type Result } from '@ott/kernel';
import { chooseSuccessor } from '@chat/domain/group-successor.js';
import type { GroupChangePorts } from './commit-group-change.js';
import { leaveGroup } from './leave-group.js';
import type { AccountErasureStore, ConnectionRepository } from './ports.js';
import { transferOwnership } from './transfer-ownership.js';

export interface EraseAccountPorts extends GroupChangePorts {
  readonly erasure: AccountErasureStore;
  readonly connections: ConnectionRepository;
}

/** A group already gone, or one whose ownership already moved, is the work already done, not a failure to retry. */
const alreadyDone = <T>(result: Result<T, AppError>): Result<void, AppError> =>
  result.ok || result.error.code === 'NOT_FOUND' || result.error.code === 'FORBIDDEN'
    ? ok(undefined)
    : result;

/**
 * FR-1.12, D-147 — erase what chat holds about a deleted account.
 *
 * 1. **Groups they own** (FR-2.5): ownership passes to the member who has been
 *    there longest (`chooseSuccessor`), with the usual "owner transferred" line;
 *    a group with nobody else in it is closed. Then they leave every group
 *    through `leaveGroup`, so the others read "<Deleted user> left".
 * 2. Every other membership (direct conversations) is soft-deleted.
 * 3. What they sent stays — text under the name "Deleted user" — except what
 *    carries a file, which is retracted (the media step deletes the object).
 * 4. Their reactions go, chat's copy of them is scrubbed, and their open
 *    connections are forgotten so nothing is pushed to them.
 *
 * **Idempotent and resumable**: each step reads what is left to do, so a crash
 * anywhere and a redelivery finish the job without repeating an effect. A group
 * whose ownership moved but whose leave did not is found again as a plain
 * membership and left.
 */
export const eraseAccount = async (
  ports: EraseAccountPorts,
  input: { readonly userId: string },
): Promise<Result<void, AppError>> => {
  const { userId } = input;
  const now = ports.clock.now();

  const owned = await ports.erasure.ownedGroups(userId);
  if (!owned.ok) return owned;
  for (const conversationId of owned.value) {
    const members = await ports.erasure.membersSince(conversationId, userId);
    if (!members.ok) return members;
    const successor = chooseSuccessor(members.value, userId);
    if (successor === null) {
      const closed = await ports.erasure.closeGroup(conversationId, userId, now);
      if (!closed.ok) return closed;
      continue;
    }
    const handedOver = alreadyDone(
      await transferOwnership(ports, { conversationId, callerId: userId, newOwnerId: successor }),
    );
    if (!handedOver.ok) return handedOver;
  }

  const groups = await ports.erasure.liveGroups(userId);
  if (!groups.ok) return groups;
  for (const conversationId of groups.value) {
    const left = alreadyDone(await leaveGroup(ports, { conversationId, userId }));
    if (!left.ok) return left;
  }

  const memberships = await ports.erasure.removeMemberships(userId, now);
  if (!memberships.ok) return memberships;
  const attachments = await ports.erasure.retractAttachments(userId, now);
  if (!attachments.ok) return attachments;
  const reactions = await ports.erasure.removeReactions(userId);
  if (!reactions.ok) return reactions;
  const scrubbed = await ports.erasure.scrub(userId, now);
  if (!scrubbed.ok) return scrubbed;

  const connections = await ports.connections.listConnectionIdsFor([userId]);
  if (!connections.ok) return connections;
  for (const connectionId of connections.value) {
    const forgotten = await ports.connections.forget(connectionId);
    if (!forgotten.ok) return forgotten;
  }
  return ok(undefined);
};
