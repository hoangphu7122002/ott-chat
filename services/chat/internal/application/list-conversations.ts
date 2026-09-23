import { ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Conversation } from '@chat/domain/conversation.js';
import type { ConversationRepository } from './ports.js';

export interface ListConversationsInput {
  readonly userId: string;
}

/** FR-2.2, FR-4.1: every (non-deleted) conversation the caller currently belongs to. */
export const listConversations = async (
  ports: { conversations: ConversationRepository },
  input: ListConversationsInput,
): Promise<Result<Conversation[], AppError>> => {
  const result = await ports.conversations.listForUser(input.userId);
  if (!result.ok) return result;
  return ok(result.value.filter((conversation) => !isDeleted(conversation)));
};
