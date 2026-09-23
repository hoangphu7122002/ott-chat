import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * `chat.*` has no foreign key to `identity.profiles` (D-104), so a test never
 * needs a real profile row — a fresh id is a valid "user" as far as this
 * schema is concerned. Each call is random (D-90): every assertion filters by
 * the id this returns, so tests run safely in parallel.
 */
export const testUserId = (): string => uuidv7();

/** Inserts a direct conversation row directly, bypassing the repository under test. */
export const createTestDirectConversation = async (
  overrides: { readonly directKey?: string } = {},
): Promise<{ readonly id: string; readonly directKey: string }> => {
  const id = uuidv7();
  const directKey = overrides.directKey ?? `${id}:direct`;
  await sql`
    insert into chat.conversations (id, kind, direct_key)
    values (${id}, 'direct', ${directKey})`;
  return { id, directKey };
};

/** Inserts a group conversation row directly, bypassing the repository under test. */
export const createTestGroupConversation = async (
  overrides: { readonly name?: string; readonly ownerId?: string } = {},
): Promise<{ readonly id: string; readonly name: string; readonly ownerId: string }> => {
  const id = uuidv7();
  const name = overrides.name ?? `Group-${id}`;
  const ownerId = overrides.ownerId ?? testUserId();
  await sql`
    insert into chat.conversations (id, kind, name, owner_id)
    values (${id}, 'group', ${name}, ${ownerId})`;
  return { id, name, ownerId };
};

/** Inserts a membership row directly, bypassing the repository under test. */
export const addTestMember = async (
  conversationId: string,
  userId: string,
  overrides: { readonly role?: string; readonly joinedAtSeq?: number } = {},
): Promise<void> => {
  await sql`
    insert into chat.conversation_members (conversation_id, user_id, role, joined_at_seq)
    values (${conversationId}, ${userId}, ${overrides.role ?? 'member'}, ${overrides.joinedAtSeq ?? 0})`;
};

/** Soft-deletes a membership row directly, bypassing the repository under test. */
export const softDeleteTestMember = async (conversationId: string, userId: string): Promise<void> => {
  await sql`
    update chat.conversation_members set deleted_at = now()
     where conversation_id = ${conversationId} and user_id = ${userId}`;
};

/** Inserts a message row directly, bypassing the repository under test. Returns the assigned `seq`. */
export const createTestMessage = async (
  conversationId: string,
  overrides: { readonly senderId?: string; readonly clientMsgId?: string; readonly body?: string } = {},
): Promise<{ readonly id: string; readonly seq: number; readonly clientMsgId: string }> => {
  const id = uuidv7();
  const senderId = overrides.senderId ?? testUserId();
  const clientMsgId = overrides.clientMsgId ?? uuidv7();
  const body = overrides.body ?? `body-${id}`;
  const rows = await sql<{ seq: string }[]>`
    insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
    values (${id}, ${conversationId}, ${senderId}, 'text', ${body}, ${clientMsgId})
    returning seq`;
  const seq = rows[0]?.seq;
  if (seq === undefined) throw new Error(`message ${id} was not assigned a seq`);
  return { id, seq: Number(seq), clientMsgId };
};

/** Soft-deletes a conversation row directly, bypassing the repository under test. */
export const softDeleteTestConversation = async (id: string): Promise<void> => {
  await sql`update chat.conversations set deleted_at = now() where id = ${id}`;
};
