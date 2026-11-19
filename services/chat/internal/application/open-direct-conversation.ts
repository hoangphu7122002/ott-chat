import {
  appError,
  err,
  ErrorCode,
  invalid,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type Result,
} from '@ott/kernel';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { blockedError } from '@chat/domain/block.js';
import { notFriendsError } from '@chat/domain/friendship.js';
import type {
  BlockChecker,
  FriendshipChecker,
  ConversationPreferenceRepository,
  ConversationRepository,
  MembershipRepository,
  OutboxRelayTrigger,
} from './ports.js';
import { wakeOutboxRelay } from './wake-outbox-relay.js';

export interface OpenDirectConversationInput {
  readonly callerId: string;
  readonly otherUserId: string;
}

/**
 * Opens (or returns) the direct conversation between two users. Opening one
 * twice is not an error — it returns the existing conversation, keyed by
 * `directKeyFor` so either party opening it first lands on the same row.
 */
export const openDirectConversation = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    /** D-120. Absent **fails closed**: no conversation is opened without the check. */
    blocks?: BlockChecker | undefined;
    /** D-159. Absent **fails closed**: no conversation is opened without the check. */
    friends?: FriendshipChecker | undefined;
    /** D-145 — woken once the new conversation row is committed. Absent: nothing to wake. */
    outboxRelay?: OutboxRelayTrigger | undefined;
    /**
     * BUG-010 — asking for the thread puts it back in the caller's list if they
     * had deleted it (history stays cleared). Absent: nothing to unhide.
     */
    preferences?: ConversationPreferenceRepository | undefined;
    clock: Clock;
  },
  input: OpenDirectConversationInput,
): Promise<Result<Conversation, AppError>> => {
  if (input.callerId === input.otherUserId) {
    return err(invalid('cannot open a direct conversation with yourself'));
  }

  // D-120: before anything is read or created, and for an existing
  // conversation too — "opening" one across a block is refused either way.
  if (ports.blocks === undefined) {
    return err(appError(ErrorCode.Internal, 'block check is not configured in this environment'));
  }
  const blocked = await ports.blocks.blockedBetween(input.callerId, input.otherUserId);
  if (!blocked.ok) return blocked;
  if (blocked.value) return err(blockedError());

  // D-159, BUG-001: friends only. After the block check, so a blocker is never
  // revealed as `NOT_FRIENDS`; for an existing conversation too.
  if (ports.friends === undefined) {
    return err(appError(ErrorCode.Internal, 'friendship check is not configured in this environment'));
  }
  const friends = await ports.friends.friendsBetween(input.callerId, input.otherUserId);
  if (!friends.ok) return friends;
  if (!friends.value) return err(notFriendsError());

  const directKey = directKeyFor(input.callerId, input.otherUserId);
  const existing = await ports.conversations.findDirectByKey(directKey);
  if (!existing.ok) return existing;
  if (existing.value !== null) {
    if (ports.preferences !== undefined) {
      const shown = await ports.preferences.unhide(existing.value.id, input.callerId);
      if (!shown.ok) return shown;
    }
    return ok(existing.value);
  }

  const now = ports.clock.now();
  const created = await ports.conversations.createDirect(uuidv7(), directKey, now);
  if (!created.ok) return created;
  // D-145 — the insert is its own committed statement, and queued a ConversationChanged.
  await wakeOutboxRelay(ports.outboxRelay);

  // The head of a conversation that does not exist yet is 0, and the filter is
  // strictly greater — so 0 means "everything in it", which is right: there is
  // nothing here that predates the founders. This read `1` until #56, which on
  // a database with no messages at all (a fresh environment, or `make ci-full`
  // rebuilding from zero) hid `seq` 1 — the first message ever sent — from the
  // very people who created the conversation. `seq` is one counter for the
  // whole table, so that is the only message it could ever have hidden, which
  // is exactly why nobody met it.
  const first = await ports.memberships.add(created.value.id, input.callerId, { value: 'member' }, 0, now);
  if (!first.ok) return first;
  // Same 0 as above, and for the same reason — both sides of a direct
  // conversation join it before it has said anything.
  const second = await ports.memberships.add(
    created.value.id,
    input.otherUserId,
    { value: 'member' },
    0,
    now,
  );
  if (!second.ok) return second;

  return created;
};
