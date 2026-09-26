import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * A minimal row in `chat.conversation_members` — enough for
 * `MembershipRepository.listMembers` to read. No FK (D-104), so this does
 * not need a real conversation or profile to exist first; random ids are
 * enough, and every assertion filters by the conversation id this returns,
 * so tests are safe to run in parallel (D-90). Copy of `notification`'s own
 * helper — each service's integration tests stand on their own (rule 3/4
 * territory: a test suite depending on another service's test helpers is
 * the same coupling the architecture rules refuse in production code).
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

/** A minimal row in `chat.messages` — enough for `MessageRepository.findById` to read. */
export const addMessage = async (
  overrides: {
    readonly id?: string;
    readonly conversationId?: string;
    readonly senderId?: string;
    readonly kind?: string;
    readonly body?: string;
    readonly deleted?: boolean;
    readonly retracted?: boolean;
    readonly retractedReason?: string;
    readonly mediaKey?: string;
    readonly mediaMeta?: Record<string, unknown>;
  } = {},
): Promise<{ id: string; conversationId: string }> => {
  const id = overrides.id ?? uuidv7();
  const conversationId = overrides.conversationId ?? newConversationId();
  await sql`
    insert into chat.messages (
      id, conversation_id, sender_id, kind, body, client_msg_id,
      deleted_at, retracted_at, retracted_reason, media_key, media_meta
    )
    values (
      ${id},
      ${conversationId},
      ${overrides.senderId ?? newUserId()},
      ${overrides.kind ?? 'text'},
      ${overrides.body ?? 'hi'},
      ${uuidv7()},
      ${overrides.deleted === true ? sql`now()` : null},
      ${overrides.retracted === true ? sql`now()` : null},
      ${overrides.retractedReason ?? null},
      ${overrides.mediaKey ?? null},
      ${overrides.mediaMeta === undefined ? null : sql`${JSON.stringify(overrides.mediaMeta)}::jsonb`}
    )
  `;
  return { id, conversationId };
};

export const newConversationId = (): string => uuidv7();
export const newUserId = (): string => uuidv7();

/** A minimal row in `chat.reactions` — enough for `ReactionRepository.listForMessage` to read (release #7). */
export const addReaction = async (messageId: string, userId: string, code = 'heart'): Promise<void> => {
  await sql`
    insert into chat.reactions (message_id, user_id, reaction)
    values (${messageId}, ${userId}, ${code})
  `;
};
