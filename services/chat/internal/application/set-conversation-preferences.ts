import {
  appError,
  err,
  ErrorCode,
  forbidden,
  notFound,
  ok,
  type AppError,
  type Clock,
  type Result,
} from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import {
  MAX_PINNED_CONVERSATIONS,
  parsePreferenceChange,
  type PreferenceChange,
} from '@chat/domain/conversation-preferences.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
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
 * Mute changes presentation only: the unread count is untouched, so unmuting
 * restores exactly what was there and FR-8.1's "accurate immediately" holds.
 */
export const setConversationPreferences = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    preferences: ConversationPreferenceRepository;
    clock: Clock;
  },
  input: SetConversationPreferencesInput,
): Promise<Result<void, AppError>> => {
  const change = parsePreferenceChange({ pinned: input.pinned, muted: input.muted });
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
  const update: { pinnedAt?: Date | null; mutedAt?: Date | null } = {};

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
  }

  return ports.preferences.set(input.conversationId, input.callerId, update);
};
