import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * A minimal row in `chat.conversation_members` — enough for
 * `ConversationMembership.listActiveRecipients` to read. No FK (D-104), so
 * this does not need a real conversation or profile to exist first; random
 * ids are enough, and every assertion filters by the conversation id this
 * returns, so tests are safe to run in parallel (D-90).
 */
export const addConversationMember = async (
  conversationId: string,
  userId: string,
  options: { readonly deleted?: boolean } = {},
): Promise<void> => {
  // `joined_at_seq` must be non-zero here: chat's `set_joined_at_seq` trigger
  // only leaves an explicit value alone when it isn't 0, and this test never
  // creates the `chat.conversations` row that a real `joined_at_seq = 0`
  // lookup would join against (no FK to require one — D-104).
  await sql`
    insert into chat.conversation_members (conversation_id, user_id, joined_at_seq, deleted_at)
    values (${conversationId}, ${userId}, 1, ${options.deleted === true ? sql`now()` : null})
  `;
};

export const newConversationId = (): string => uuidv7();
export const newUserId = (): string => uuidv7();
