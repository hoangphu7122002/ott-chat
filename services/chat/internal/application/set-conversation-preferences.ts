import {
  appError,
  err,
  ErrorCode,
  forbidden,
  notFound,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import {
  MAX_PINNED_CONVERSATIONS,
  parsePreferenceChange,
  type PreferenceChange,
} from '@chat/domain/conversation-preferences.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { ChatRate, takeRate } from './rate-rules.js';
import type {
  ConversationPreferenceRepository,
  ConversationRepository,
  MembershipRepository,
} from './ports.js';

export interface SetConversationPreferencesInput extends PreferenceChange {
  readonly conversationId: string;
  readonly callerId: string;
}

/**
 * Pin and/or mute one conversation **in the caller's own list**. Nobody else
 * sees any of it, and it is not a message: no system line, no event, no `seq`.
 *
 * Both are idempotent on purpose. Pinning what is already pinned keeps its
 * original `pinnedAt` (the repository sets a date only where none is set) —
 * re-sending the same request, from a retry or a second device, must not move
 * the conversation up the pins. Unpinning what is not pinned is success. A
 * client therefore never needs to read before it writes.
 *
 * A caller who is not a current member is refused (AGENTS rule 12), and a pin
 * beyond `MAX_PINNED_CONVERSATIONS` is a 409 that names the limit, so the user
 * is told what to do about it.
 *
 * Archive and mark-unread (FR-2.11, D-171) ride the same call and the same row.
 * Both are per member, idempotent and read-free. Archived is derived from the
 * head recorded at archive time, so a newer message brings the thread back with
 * nothing on the send path. Mark-unread is a flag that opening the thread clears.
 *
 * Mute changes presentation only: the unread count is untouched, so unmuting
 * restores exactly what was there and FR-8.1's "accurate immediately" holds.
 */
export const setConversationPreferences = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    preferences: ConversationPreferenceRepository;
    clock: Clock;
    /** FR-11.1 — absent: unlimited (`make dev`, unit tests of other rules). */
    limiter?: RateLimiter | undefined;
  },
  input: SetConversationPreferencesInput,
): Promise<Result<void, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.preference, input.callerId);
  if (!limited.ok) return limited;

  const change = parsePreferenceChange({
    pinned: input.pinned,
    muted: input.muted,
    archived: input.archived,
    markedUnread: input.markedUnread,
  });
  if (!change.ok) return change;

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const now = ports.clock.now();
  const update: {
    pinnedAt?: Date | null;
    mutedAt?: Date | null;
    archivedAt?: Date | null;
    markedUnreadAt?: Date | null;
  } = {};

  // FR-2.11 — archive is per member and never a message. Archiving drops the
  // pin (a pinned row inside the Archived section would sort nowhere sensible);
  // a pin in the same request wins over the archive.
  if (change.value.archived === true) {
    update.archivedAt = now;
    update.pinnedAt = null;
  }
  if (change.value.archived === false) update.archivedAt = null;
  if (change.value.markedUnread === true) update.markedUnreadAt = now;
  if (change.value.markedUnread === false) update.markedUnreadAt = null;

  if (change.value.pinned === false) update.pinnedAt = null;
  if (change.value.muted === true) update.mutedAt = now;
  if (change.value.muted === false) update.mutedAt = null;

  if (change.value.pinned === true) {
    // The others only: re-pinning this one is not a new pin. A second device
    // pinning at the same instant may let one through; the limit is a courtesy
    // to the list, not an invariant worth a lock.
    const others = await ports.preferences.countPinned(input.callerId, input.conversationId);
    if (!others.ok) return others;
    if (others.value >= MAX_PINNED_CONVERSATIONS) {
      return err(
        appError(
          ErrorCode.Conflict,
          `you can pin at most ${MAX_PINNED_CONVERSATIONS} conversations — unpin one first`,
          { limit: MAX_PINNED_CONVERSATIONS },
        ),
      );
    }
    update.pinnedAt = now;
    update.archivedAt = null; // pinning is bringing it back to the main list
  }

  return ports.preferences.set(input.conversationId, input.callerId, update);
};
