import { ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import { uuidv7 } from '@ott/kernel';
import { ChatRate, takeRate } from './rate-rules.js';
import { createGroupName } from '@chat/domain/group-name.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

export interface CreateGroupInput {
  readonly ownerId: string;
  readonly name: string;
  /** UC-05: the people added at creation, as members. The owner and repeats are ignored. */
  readonly memberIds?: readonly string[];
}

/**
 * FR-2.1: create a group. The creator is its first member, with role
 * `owner` (FR-2.7) and `joinedAtSeq` `1` — a brand-new group has no
 * messages yet, so "one past the head" is `1`.
 *
 * D-121: the whole of it — the conversation, every founder's membership and
 * the `group_created` system message — is one transaction. The founders are
 * not announced with a separate `members_added`: they are part of the group
 * being created, and `group_created` is written after them, so every founder
 * sees it (`commitGroupChange`'s `joinedAtSeq` rule).
 */
export const createGroup = async (
  /** `limiter` (E06, FR-11.1): per-user group-creation limit. Absent: unlimited. */
  ports: GroupChangePorts & { limiter?: RateLimiter | undefined },
  input: CreateGroupInput,
): Promise<Result<Conversation, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.createGroup, input.ownerId);
  if (!limited.ok) return limited;

  const name = createGroupName(input.name);
  if (!name.ok) return name;

  return commitGroupChange(ports, async (stores, now) => {
    const created = await stores.conversations.createGroup(uuidv7(), name.value, input.ownerId, now);
    if (!created.ok) return created;

    // The head of a conversation that does not exist yet is 0, and the filter is
    // strictly greater — so 0 means "everything in it", which is right: there is
    // nothing here that predates the founders. This read `1` until #56, which on
    // a database with no messages at all (a fresh environment, or `make ci-full`
    // rebuilding from zero) hid `seq` 1 — the first message ever sent — from the
    // very people who created the conversation. `seq` is one counter for the
    // whole table, so that is the only message it could ever have hidden, which
    // is exactly why nobody met it.
    const membership = await stores.memberships.add(
      created.value.id,
      input.ownerId,
      { value: 'owner' },
      0,
      now,
    );
    if (!membership.ok) return membership;

    // UC-05, FR-2.3: the founders join a group with no messages, so floor 0 is
    // "from the moment they joined" for them exactly as it is for the owner.
    const founders = new Set((input.memberIds ?? []).filter((id) => id !== input.ownerId));
    for (const userId of founders) {
      const added = await stores.memberships.add(created.value.id, userId, { value: 'member' }, 0, now);
      if (!added.ok) return added;
    }

    return ok({
      value: created.value,
      conversationId: created.value.id,
      event: { type: 'group_created', actorId: input.ownerId, name: name.value.value },
      conversationChanged: true,
    });
  });
};
