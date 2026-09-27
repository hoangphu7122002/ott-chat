import { type AppError, type Clock, type Result } from '@ott/kernel';
import { uuidv7 } from '@ott/kernel';
import { createGroupName } from '@chat/domain/group-name.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationRepository, MembershipRepository } from './ports.js';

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
 */
export const createGroup = async (
  ports: { conversations: ConversationRepository; memberships: MembershipRepository; clock: Clock },
  input: CreateGroupInput,
): Promise<Result<Conversation, AppError>> => {
  const name = createGroupName(input.name);
  if (!name.ok) return name;

  const now = ports.clock.now();
  const created = await ports.conversations.createGroup(uuidv7(), name.value, input.ownerId, now);
  if (!created.ok) return created;

  // The head of a conversation that does not exist yet is 0, and the filter is
  // strictly greater — so 0 means "everything in it", which is right: there is
  // nothing here that predates the founders. This read `1` until #56, which on
  // a database with no messages at all (a fresh environment, or `make ci-full`
  // rebuilding from zero) hid `seq` 1 — the first message ever sent — from the
  // very people who created the conversation. `seq` is one counter for the
  // whole table, so that is the only message it could ever have hidden, which
  // is exactly why nobody met it.
  const membership = await ports.memberships.add(created.value.id, input.ownerId, { value: 'owner' }, 0, now);
  if (!membership.ok) return membership;

  // UC-05, FR-2.3: the founders join a group with no messages, so floor 0 is
  // "from the moment they joined" for them exactly as it is for the owner.
  const founders = new Set((input.memberIds ?? []).filter((id) => id !== input.ownerId));
  for (const userId of founders) {
    const added = await ports.memberships.add(created.value.id, userId, { value: 'member' }, 0, now);
    if (!added.ok) return added;
  }

  return created;
};
