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

/**
 * A real `identity.profiles` row, for the one thing chat reads across the
 * schema boundary: a display name (T10, AGENTS rule 6).
 *
 * Chat does not own this table and must not insert into it, so this goes
 * through the same door the real signup path does — `auth.users`, and the
 * `handle_new_user` trigger writes the profile. That is also the only way:
 * there is no direct insert, by design, because an account can never exist
 * without a profile. Same helper, same reasoning, as identity's own
 * `tests/integration/support.ts`.
 *
 * Every other helper here still uses a bare `testUserId()`: with no foreign
 * key to `identity.profiles` (D-104), a membership or a message can name an id
 * that has no profile at all, and most of these tests are about what chat does
 * with its own rows. A test only needs this when it is about the name.
 */
export const createTestProfile = async (
  overrides: { readonly displayName?: string } = {},
): Promise<{ readonly id: string; readonly displayName: string }> => {
  const id = uuidv7();
  const email = `chat-test-${id}@example.test`;
  const displayName = overrides.displayName ?? `Người dùng ${id.slice(0, 8)}`;
  // postgres.js will not encode a bare object into jsonb — it has to be a
  // string. Serialising explicitly is the fix.
  await sql`insert into auth.users (id, email, raw_user_meta_data)
            values (${id}, ${email}, ${JSON.stringify({ display_name: displayName })})`;

  const rows = await sql<{ display_name: string }[]>`
    select display_name from identity.profiles where id = ${id}`;
  const written = rows[0]?.display_name;
  if (written === undefined) throw new Error(`profile for ${id} was not created by the trigger`);

  return { id, displayName: written };
};

/**
 * Soft-deletes a profile, filtered by its own id (D-90).
 *
 * What this sets up is the case the whole design turns on: a soft-deleted
 * profile must **still resolve** to its name. Nothing here is ever
 * hard-deleted precisely so a reference stays resolvable (AGENTS rule 6,
 * NFR-10), and a member who left still sent the messages they sent.
 */
export const softDeleteTestProfile = async (id: string): Promise<void> => {
  await sql`update identity.profiles set deleted_at = now() where id = ${id}`;
};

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
