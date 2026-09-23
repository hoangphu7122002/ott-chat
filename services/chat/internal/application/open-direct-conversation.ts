import { err, invalid, ok, uuidv7, type AppError, type Clock, type Result } from '@ott/kernel';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationRepository, MembershipRepository } from './ports.js';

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
  ports: { conversations: ConversationRepository; memberships: MembershipRepository; clock: Clock },
  input: OpenDirectConversationInput,
): Promise<Result<Conversation, AppError>> => {
  if (input.callerId === input.otherUserId) {
    return err(invalid('cannot open a direct conversation with yourself'));
  }

  const directKey = directKeyFor(input.callerId, input.otherUserId);
  const existing = await ports.conversations.findDirectByKey(directKey);
  if (!existing.ok) return existing;
  if (existing.value !== null) return ok(existing.value);

  const now = ports.clock.now();
  const created = await ports.conversations.createDirect(uuidv7(), directKey, now);
  if (!created.ok) return created;

  const first = await ports.memberships.add(created.value.id, input.callerId, { value: 'member' }, 1, now);
  if (!first.ok) return first;
  const second = await ports.memberships.add(
    created.value.id,
    input.otherUserId,
    { value: 'member' },
    1,
    now,
  );
  if (!second.ok) return second;

  return created;
};
